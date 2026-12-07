'use strict';
// Orchestration: trusted policy → isolated workspaces → identical checks on base
// and head → classification → integrity analysis → evidence.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');

const git = require('./git');
const { parseConfigText, ConfigError } = require('./config');
const { runSandboxed, startService, buildEnv, dockerAvailable, hasPrlimit, hostInfo } = require('./sandbox');
const { classifyCheck, combineRuns, compareTests, decideVerdict, OUTCOMES, VERDICTS } = require('./classify');
const { analyzeIntegrity, blockingFlags } = require('./integrity');
const { createRedactor } = require('./redact');
const { sha256, stableStringify, treeHash, safeJoin, listFiles } = require('./util');
const runners = require('./runners');
const pkg = require('../package.json');

const EVIDENCE_SCHEMA_VERSION = 1;

class UsageError extends Error { constructor(m) { super(m); this.name = 'UsageError'; } }

function toolVersion(cmd, args, env) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env, timeout: 15000 });
  return r.status === 0 ? r.stdout.trim().split('\n')[0] : null;
}

/** Trusted policy: from an explicit file, or from the BASE commit. Never from head. */
function loadPolicy({ repo, baseCommit, configPath }) {
  if (configPath) {
    const abs = path.resolve(configPath);
    let text;
    try { text = fs.readFileSync(abs, 'utf8'); } catch (e) { throw new ConfigError(`cannot read configuration ${configPath}: ${e.code || e.message}`); }
    const cfg = parseConfigText(text, path.basename(abs));
    const root = path.dirname(abs);
    const insideRepo = abs.startsWith(path.resolve(repo) + path.sep);
    const accDir = cfg.acceptance.dir ? safeJoin(root, cfg.acceptance.dir) : null;
    return {
      cfg, configHash: sha256(text),
      source: { kind: 'file', name: path.basename(abs), insideRepository: insideRepo },
      policyPaths: insideRepo ? [path.relative(path.resolve(repo), abs).split(path.sep).join('/'), ...(accDir ? [path.relative(path.resolve(repo), accDir).split(path.sep).join('/')] : [])] : [],
      listAcceptance() {
        if (!accDir) return [];
        if (!fs.existsSync(accDir)) throw new ConfigError(`acceptance directory ${cfg.acceptance.dir} does not exist next to ${path.basename(abs)}`);
        return listFiles(accDir);
      },
      readAcceptance(rel) { return fs.readFileSync(safeJoin(accDir, rel)); },
    };
  }
  const buf = git.readFileAt(repo, baseCommit, 'patchtrial.json');
  if (!buf) throw new ConfigError('no --config given and the base revision has no patchtrial.json');
  const text = buf.toString('utf8');
  const cfg = parseConfigText(text, 'patchtrial.json (base revision)');
  const accDir = cfg.acceptance.dir;
  return {
    cfg, configHash: sha256(text),
    source: { kind: 'base-commit', name: 'patchtrial.json', commit: baseCommit },
    policyPaths: ['patchtrial.json', ...(accDir ? [accDir] : [])],
    listAcceptance() {
      if (!accDir) return [];
      return git.listFilesAt(repo, baseCommit, accDir).map((f) => f.slice(accDir.replace(/\/$/, '').length + 1));
    },
    readAcceptance(rel) {
      const b = git.readFileAt(repo, baseCommit, `${accDir.replace(/\/$/, '')}/${rel}`);
      if (!b) throw new ConfigError(`acceptance file ${rel} is not in the base revision`);
      return b;
    },
  };
}

function writeFileIn(root, rel, content) {
  const p = safeJoin(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  // Replace whatever is there (including a symlink planted by the candidate).
  try { fs.rmSync(p, { force: true, recursive: true }); } catch { /* ignore */ }
  fs.writeFileSync(p, content);
}

/**
 * Pin every check's definition files so both revisions run identical checks.
 * Returns per-check provenance.
 */
function materializeChecks({ cfg, policy, repo, base, head, ws }) {
  const mount = cfg.acceptance.mountAt.replace(/\/$/, '');
  const written = new Map(); // path -> sha
  const put = (rel, content) => {
    const h = sha256(content);
    if (written.has(rel) && written.get(rel) !== h) throw new ConfigError(`two checks pin different contents to ${rel}`);
    written.set(rel, h);
    writeFileIn(ws.base, rel, content); writeFileIn(ws.head, rel, content);
  };
  // The mount point is reserved for trusted files; remove anything the revisions placed there.
  const notes = [];
  for (const side of ['base', 'head']) {
    const p = safeJoin(ws[side], mount);
    if (fs.existsSync(p)) { fs.rmSync(p, { recursive: true, force: true }); notes.push(`${side} revision contained ${mount}/, which is reserved for trusted acceptance files; it was removed`); }
  }
  const acceptanceFiles = [];
  if (cfg.acceptance.dir) {
    for (const rel of policy.listAcceptance()) {
      const content = policy.readAcceptance(rel);
      put(`${mount}/${rel}`, content);
      acceptanceFiles.push({ path: rel, sha256: sha256(content) });
    }
  }

  const provenance = {};
  for (const check of cfg.checks) {
    const files = [];
    const resolve = (f) => {
      if (check.source === 'trusted') {
        const rel = `${mount}/${f}`;
        if (!written.has(rel)) throw new ConfigError(`check ${check.id}: ${f} is not in the acceptance directory`);
        files.push({ path: f, mountedAt: rel, origin: 'trusted', sha256: written.get(rel) });
        return rel;
      }
      const from = check.source === 'base' ? base : head;
      const other = check.source === 'base' ? head : base;
      const content = git.readFileAt(repo, from, f);
      if (!content) throw new ConfigError(`check ${check.id}: ${f} does not exist in the ${check.source} revision`);
      const otherContent = git.readFileAt(repo, other, f);
      put(f, content);
      const sameOnBoth = otherContent && sha256(otherContent) === sha256(content);
      files.push({
        path: f, origin: check.source, sha256: sha256(content),
        otherRevision: !otherContent ? 'absent' : sameOnBoth ? 'identical' : 'different',
      });
      return f;
    };
    check.resolvedFiles = check.runner === 'playwright' ? check.files.filter((f) => f !== check.flow).map(resolve) : check.files.map(resolve);
    if (check.runner === 'playwright') {
      const rel = resolve(check.flow);
      check.resolvedFlowRel = rel;
    }
    // Candidate-supplied tests are only independent if they are byte-identical to the base revision.
    const independent = check.source !== 'head' || files.every((f) => f.otherRevision === 'identical');
    const explanation = check.source === 'trusted'
      ? 'Test definitions come from the trusted acceptance directory, outside the candidate change.'
      : check.source === 'base'
        ? `Test definitions are pinned to the base revision and copied over the head revision${files.some((f) => f.otherRevision !== 'identical') ? ' (the candidate changed or removed them; its version was not used)' : ''}.`
        : independent
          ? 'Test definitions are read from the head revision but are identical to the base revision.'
          : 'Test definitions were supplied or changed by the candidate change, so they are not independent evidence; they were copied onto the base revision so both sides run the same tests.';
    provenance[check.id] = { source: check.source, independent, explanation, files };
  }
  return { provenance, acceptanceFiles, notes };
}

/**
 * Tests added or changed by the candidate are run as their own check, on both
 * revisions, and marked as candidate-supplied (not independent evidence).
 */
function addCandidateTestsCheck(cfg, changedFiles) {
  if (!cfg.candidateTests) return;
  const { matchesAny } = require('./util');
  const pinned = new Set(cfg.checks.flatMap((c) => (c.source === 'base' ? c.files : [])));
  const mount = cfg.acceptance.mountAt.replace(/\/$/, '') + '/';
  const files = changedFiles
    .filter((f) => ['A', 'M', 'R', 'C'].includes(f.status))
    .map((f) => f.path)
    .filter((p) => /\.(?:[cm]?js)$/.test(p) && matchesAny(p, cfg.integrity.testGlobs) && !pinned.has(p) && !p.startsWith(mount));
  if (!files.length) return;
  let id = 'candidate-tests';
  while (cfg.checks.some((c) => c.id === id)) id += '-auto';
  cfg.checks.push({
    id, description: 'Tests added or changed by the candidate change, run on both revisions (discovered automatically).',
    intent: 'fix', runner: 'node-test', source: 'head', files, requiredTests: [], args: cfg.candidateTests.args,
    timeoutMs: cfg.candidateTests.timeoutMs || cfg.limits.timeoutMs, repeat: 1, auto: true,
  });
}

async function runVerification(options) {
  const {
    repo: repoArg, base: baseRef, head: headRef, config: configPath, out: outDir,
    repeat: repeatOverride, isolation: isolationOverride, signal, log = () => {}, keepWorkspaces = false,
    env: hostEnv = process.env,
  } = options;
  if (!repoArg) throw new UsageError('--repo is required');
  if (!baseRef || !headRef) throw new UsageError('--base and --head are required');
  const repo = path.resolve(repoArg);
  if (!fs.existsSync(repo) || !git.isRepo(repo)) throw new UsageError(`${repoArg} is not a git repository`);

  const startedAt = new Date();
  const base = git.resolveCommit(repo, baseRef);
  const head = git.resolveCommit(repo, headRef);
  const policy = loadPolicy({ repo, baseCommit: base.commit, configPath });
  const cfg = policy.cfg;
  if (isolationOverride) cfg.isolation = isolationOverride;
  if (repeatOverride) for (const c of cfg.checks) c.repeat = repeatOverride;
  if (cfg.isolation === 'docker' && !dockerAvailable()) {
    throw new UsageError('isolation "docker" was requested but the Docker daemon is not reachable');
  }

  fs.mkdirSync(outDir, { recursive: true });
  const outAbs = path.resolve(outDir);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'patchtrial-'));
  const ws = { base: path.join(tmpRoot, 'base'), head: path.join(tmpRoot, 'head') };
  const redact = createRedactor({
    env: hostEnv,
    pathMap: [[ws.base, '<base-workspace>'], [ws.head, '<head-workspace>'], [tmpRoot, '<tmp>'], [outAbs, '<out>'], [repo, '<repo>'], [os.homedir(), '~']],
  });

  try {
    log(`base ${base.commit.slice(0, 12)}  ${base.subject}`);
    log(`head ${head.commit.slice(0, 12)}  ${head.subject}`);
    git.exportTree(repo, base.commit, ws.base);
    git.exportTree(repo, head.commit, ws.head);
    const changedFiles = git.diffNameStatus(repo, base.commit, head.commit);
    addCandidateTestsCheck(cfg, changedFiles);
    const mat = materializeChecks({ cfg, policy, repo, base: base.commit, head: head.commit, ws });
    for (const c of cfg.checks) if (c.runner === 'playwright') c.resolvedFlow = { base: path.join(ws.base, c.resolvedFlowRel), head: path.join(ws.head, c.resolvedFlowRel) };
    const workspaceHash = { base: treeHash(ws.base), head: treeHash(ws.head) };

    const sideEnv = {};
    for (const side of ['base', 'head']) {
      const home = path.join(tmpRoot, `home-${side}`); const tmp = path.join(tmpRoot, `tmp-${side}`);
      fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(tmp, { recursive: true });
      sideEnv[side] = buildEnv({ home, tmp, pass: cfg.env.pass, set: cfg.env.set });
    }
    const execFor = (side, network) => (argv, o = {}) => runSandboxed({
      argv, cwd: ws[side], env: sideEnv[side], timeoutMs: o.timeoutMs || cfg.limits.timeoutMs,
      maxOutputBytes: cfg.limits.maxOutputBytes, signal, limits: cfg.limits, isolation: cfg.isolation, docker: cfg.docker,
      network: network || cfg.docker.checkNetwork,
    });

    // Setup (dependency installation) per revision.
    const setup = {};
    for (const side of ['base', 'head']) {
      if (!cfg.setup) { setup[side] = { status: 'skipped', note: 'no setup command configured' }; continue; }
      log(`setup ${side}: ${cfg.setup.command.join(' ')}`);
      const p = await execFor(side, cfg.docker.setupNetwork)(cfg.setup.command, { timeoutMs: cfg.setup.timeoutMs });
      const ok = p.exitCode === 0 && !p.timedOut && !p.cancelled && !p.spawnError;
      setup[side] = {
        status: ok ? 'passed' : p.cancelled ? 'cancelled' : 'failed',
        exitCode: p.exitCode, timedOut: p.timedOut, durationMs: p.durationMs,
        note: ok ? 'setup succeeded' : p.cancelled ? 'cancelled' : p.spawnError || (p.timedOut ? `setup timed out after ${cfg.setup.timeoutMs} ms` : `setup exited with status ${p.exitCode}${keyLine(p.stderr || p.stdout) ? ': ' + redact(keyLine(p.stderr || p.stdout)) : ''}`),
        stdout: redact(p.stdout), stderr: redact(p.stderr),
      };
    }

    const checks = [];
    for (const check of cfg.checks) {
      const runner = runners.get(check.runner);
      const sides = {};
      for (const side of ['base', 'head']) {
        const runs = [];
        if (signal && signal.aborted) { runs.push({ status: 'cancelled', notes: ['cancelled before start'], tests: [], artifacts: [] }); sides[side] = { status: 'cancelled', runs }; continue; }
        if (setup[side].status === 'failed' || setup[side].status === 'cancelled') {
          runs.push({ status: setup[side].status === 'cancelled' ? 'cancelled' : 'infra', notes: [`setup failed on the ${side} revision: ${setup[side].note}`], tests: [], artifacts: [] });
          sides[side] = { status: runs[0].status, runs }; continue;
        }
        for (let n = 1; n <= check.repeat; n++) {
          log(`check ${check.id} on ${side}${check.repeat > 1 ? ` (run ${n}/${check.repeat})` : ''}`);
          const artifactsRel = path.join('artifacts', check.id, side, `run-${n}`);
          const artifactsDir = path.join(outAbs, artifactsRel);
          fs.mkdirSync(artifactsDir, { recursive: true });
          const ctx = {
            workspace: ws[side], side, run: n, artifactsDir, artifactsRel, signal, isolation: cfg.isolation,
            exec: execFor(side),
            startService: (argv, extraEnv, port) => startService({
              argv, cwd: ws[side], env: { ...sideEnv[side], ...extraEnv }, maxOutputBytes: cfg.limits.maxOutputBytes,
              limits: cfg.limits, isolation: cfg.isolation, docker: cfg.docker,
              network: cfg.isolation === 'docker' ? 'bridge' : undefined, publish: cfg.isolation === 'docker' ? [{ host: port, container: port }] : [],
            }),
          };
          const runCheck = { ...check, resolvedFlow: check.resolvedFlow ? check.resolvedFlow[side] : undefined };
          let r;
          try { r = await runner.run(runCheck, ctx); } catch (e) { r = { status: 'infra', notes: [`runner error: ${e.message}`], tests: [], artifacts: [], proc: null }; }
          runs.push(r);
          if (fs.existsSync(artifactsDir) && fs.readdirSync(artifactsDir).length === 0) fs.rmdirSync(artifactsDir);
          if (r.status === 'cancelled' || r.status === 'infra') break;
        }
        sides[side] = { status: combineRuns(runs.map((r) => ({ status: r.status }))), runs };
      }
      const outcome = classifyCheck(check.intent, sides.base.status, sides.head.status);
      const prov = mat.provenance[check.id];
      const tests = compareTests((sides.base.runs[0] && sides.base.runs[0].tests) || [], (sides.head.runs[0] && sides.head.runs[0].tests) || []);
      const sideNote = (s) => (sides[s].status === 'flaky' ? 'results differed between repeated runs (flaky)' : (sides[s].runs[0] && sides[s].runs[0].notes || []).join('; '));
      const explanation = outcome === 'infrastructure-error' || outcome === 'inconclusive'
        ? `base: ${sides.base.status} (${sideNote('base')}); head: ${sides.head.status} (${sideNote('head')})`
        : OUTCOMES[outcome].label;
      checks.push({
        id: check.id, description: check.description, intent: check.intent, runner: check.runner, auto: !!check.auto,
        definition: runner.describe(check),
        definitionHash: sha256(stableStringify({ check: { ...check, resolvedFlow: undefined, resolvedFiles: undefined, resolvedFlowRel: undefined }, files: prov.files.map((f) => f.sha256) })),
        requiredTests: check.requiredTests, repeat: check.repeat, timeoutMs: check.timeoutMs,
        provenance: prov, outcome, outcomeLabel: OUTCOMES[outcome].label, explanation, tests,
        base: serializeSide(sides.base, redact), head: serializeSide(sides.head, redact),
      });
      log(`  → ${outcome}`);
    }

    const integrity = analyzeIntegrity({ repo, base: base.commit, head: head.commit, changedFiles, integrity: cfg.integrity, policyPaths: policy.policyPaths });
    for (const n of mat.notes) integrity.flags.push({ rule: 'reserved-path-used', severity: 'high', file: cfg.acceptance.mountAt, line: null, evidence: null, message: n });
    // Pinned check files the candidate tried to change.
    for (const c of checks) {
      for (const f of c.provenance.files) {
        if (c.provenance.source === 'base' && f.otherRevision !== 'identical') {
          integrity.flags.push({ rule: 'pinned-test-changed', severity: 'info', file: f.path, line: null, evidence: null, message: `${f.path} is pinned for check ${c.id}; the candidate ${f.otherRevision === 'absent' ? 'deleted' : 'changed'} it, so the base version ran on both revisions` });
        }
      }
    }
    for (const f of integrity.flags) { f.message = redact(f.message); if (f.evidence) f.evidence = redact(f.evidence); }
    const blocking = blockingFlags(integrity.flags, cfg.integrity.failOn);
    const verdict = decideVerdict(checks, { blocking, requireIndependent: cfg.requireIndependent });
    if (verdict.status === 'infrastructure-error') {
      const failedSetup = ['base', 'head'].filter((x) => setup[x].status === 'failed');
      if (failedSetup.length) {
        verdict.reasons = [
          ...failedSetup.map((x) => `setup failed on the ${x} revision (${cfg.setup.command.join(' ')}): ${setup[x].note}`),
          `${checks.filter((c) => c.outcome === 'infrastructure-error').length} check(s) could not run on that revision, so the change could not be judged`,
        ];
      }
    }
    verdict.exitCode = VERDICTS[verdict.status].exitCode;
    verdict.title = VERDICTS[verdict.status].title;
    verdict.summary = summarize(verdict, checks);

    const playwright = cfg.checks.some((c) => c.runner === 'playwright') ? (() => { try { return require('playwright/package.json').version; } catch { return null; } })() : null;
    const evidence = {
      schema: 'https://github.com/velutinous/patchtrial/schema/evidence.schema.json',
      schemaVersion: EVIDENCE_SCHEMA_VERSION,
      runId: crypto.randomUUID(),
      tool: { name: 'patchtrial', version: pkg.version },
      startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(),
      verdict,
      subject: {
        repository: { name: path.basename(repo), remote: git.remoteUrl(repo) },
        base: { ...base, workspaceHash: workspaceHash.base },
        head: { ...head, workspaceHash: workspaceHash.head },
        changedFiles,
      },
      policy: {
        configVersion: cfg.version, configHash: policy.configHash, source: policy.source,
        acceptance: { dir: cfg.acceptance.dir, mountAt: cfg.acceptance.mountAt, files: mat.acceptanceFiles },
        requireIndependent: cfg.requireIndependent, integrityFailOn: cfg.integrity.failOn,
        warnings: policy.source.kind === 'file' && policy.source.insideRepository
          ? ['The configuration was read from inside the repository working tree. If that working tree is the candidate checkout, the candidate controls the policy. In CI, read it from the base branch or a separate trusted checkout.'] : [],
      },
      environment: {
        isolation: cfg.isolation,
        docker: cfg.isolation === 'docker' ? { image: cfg.docker.image, checkNetwork: cfg.docker.checkNetwork, setupNetwork: cfg.docker.setupNetwork, server: dockerAvailable() } : null,
        host: hostInfo(),
        tools: {
          patchtrial: pkg.version, node: process.version, nodeOnPath: toolVersion('node', ['--version'], sideEnv.base),
          npm: toolVersion('npm', ['--version'], sideEnv.base), git: git.gitVersion(), playwright,
          prlimit: !!hasPrlimit(),
        },
        envVariables: Object.keys(sideEnv.base).sort(),
        envSet: cfg.env.set,
        limits: cfg.limits,
        setupCommand: cfg.setup ? cfg.setup.command : null,
        environmentHash: sha256(stableStringify({ isolation: cfg.isolation, docker: cfg.isolation === 'docker' ? cfg.docker : null, node: process.version, env: Object.keys(sideEnv.base).sort(), set: cfg.env.set, limits: cfg.limits, setup: cfg.setup })),
      },
      setup,
      checks,
      integrity: { flags: integrity.flags, blocking: blocking.map((f) => f.rule), limitations: integrity.limitations },
      limitations: [
        'Only the configured checks were run. A verified result means these checks failed before and pass after the change; it does not mean the whole application is correct.',
        'Screenshots, traces and videos illustrate a run. Only explicit assertions decide a browser check.',
        ...(cfg.isolation === 'process' ? ['Process isolation scrubs secrets and limits time, output and resources, but candidate code still runs as the current user and can reach the network. Use isolation "docker" for untrusted changes.'] : []),
      ],
      reproduce: {
        command: ['patchtrial', 'run', '--repo', '<path-to-repo>', '--base', base.commit, '--head', head.commit,
          ...(configPath ? ['--config', '<path-to>/' + path.basename(configPath)] : []), '--isolation', cfg.isolation,
          ...(repeatOverride ? ['--repeat', String(repeatOverride)] : [])].join(' '),
        note: 'Re-running with the same commits, configuration, tool versions and isolation should give the same check outcomes. Compare workspaceHash, configHash, definitionHash and environmentHash to confirm the inputs are identical.',
      },
      redactions: redact.count(),
    };
    return evidence;
  } finally {
    if (!keepWorkspaces) fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

function serializeSide(side, redact) {
  return {
    status: side.status,
    runs: side.runs.map((r, i) => ({
      run: i + 1, status: r.status, notes: (r.notes || []).map(redact), counts: r.counts || null,
      exitCode: r.proc ? r.proc.exitCode : null, timedOut: r.proc ? !!r.proc.timedOut : false,
      durationMs: r.proc ? r.proc.durationMs : null,
      tests: (r.tests || []).map((t) => ({ ...t, name: redact(t.name), message: t.message ? redact(t.message).slice(0, 4000) : null })),
      stdout: r.proc ? redact(r.proc.stdout) : '', stderr: r.proc ? redact(r.proc.stderr) : '',
      artifacts: r.artifacts || [],
      browser: r.browser ? redactBrowser(r.browser, redact) : null,
    })),
  };
}

function redactBrowser(b, redact) {
  return {
    ...b,
    steps: b.steps.map((s) => ({ ...s, actual: s.actual === null ? null : redact(s.actual), error: s.error ? redact(s.error) : null })),
    consoleErrors: b.consoleErrors.map((c) => ({ ...c, text: redact(c.text) })),
    pageErrors: b.pageErrors.map((p) => ({ ...p, message: redact(p.message), stack: p.stack ? redact(p.stack) : null })),
    networkFailures: b.networkFailures.map((n) => ({ ...n, url: redact(n.url) })),
    blockedRequests: b.blockedRequests.map((n) => ({ ...n, url: redact(n.url) })),
  };
}

/** The most informative line of a failing command's output (npm/yarn/pnpm errors first). */
function keyLine(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return (lines.find((l) => /\b(E[A-Z]{3,}|ERR!|error)\b/.test(l) && !/^npm (error|ERR!) (A complete log|Log files)/.test(l)) || lines[lines.length - 1] || '').slice(0, 300);
}

function summarize(verdict, checks) {
  const indep = checks.filter((c) => c.intent === 'fix' && c.provenance.independent);
  const fixed = indep.filter((c) => c.outcome === 'fixed').length;
  const fix = indep.length;
  const guard = checks.filter((c) => c.intent === 'guard');
  const held = guard.filter((c) => c.outcome === 'held').length;
  const lead = {
    verified: 'The change fixes what the independent checks test, and no guard check regressed.',
    'not-verified': 'The checks do not show that the change fixes the problem.',
    regression: 'A check that passed before the change fails after it.',
    'integrity-violation': 'The change weakens verification (tests, skips, scripts or policy). Review it before trusting any result.',
    'infrastructure-error': 'A check could not run, so the change could not be judged.',
    inconclusive: 'Some checks did not produce a usable result (timeout, skipped, flaky or no tests).',
    cancelled: 'The run was cancelled.',
  }[verdict.status];
  return `${lead} Independent fix checks: ${fixed}/${fix} fail before and pass after. Guard checks: ${held}/${guard.length} held.`;
}

module.exports = { runVerification, loadPolicy, materializeChecks, UsageError, EVIDENCE_SCHEMA_VERSION };
