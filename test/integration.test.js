'use strict';
// End-to-end runs of the engine against small real git repositories.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runVerification } = require('../src/engine');
const { writeReports } = require('../src/evidence');
const { makeRepo, writeConfig, tmpdir, LIB_BUGGY, LIB_FIXED, ACCEPT, GUARD, basicConfig } = require('./helpers');

const PKG = '{"name":"fixture","private":true}\n';

function scenario(headFiles, { cfg = basicConfig(), accept = ACCEPT, baseFiles = {} } = {}) {
  const repo = makeRepo([
    { name: 'base', files: { 'package.json': PKG, 'lib.js': LIB_BUGGY, 'test/mul.test.js': GUARD, ...baseFiles } },
    { name: 'head', files: headFiles },
  ]);
  const config = writeConfig(cfg, { 'acceptance/add.test.js': accept });
  return { repo, config };
}

async function verify(s, extra = {}) {
  return runVerification({ repo: s.repo.dir, base: s.repo.ids.base, head: s.repo.ids.head, config: s.config, out: tmpdir('pt-out-'), ...extra });
}

const outcome = (ev, id) => ev.checks.find((c) => c.id === id).outcome;

test('a genuine fix is verified, tied to exact commits and hashes', async () => {
  const s = scenario({ 'lib.js': LIB_FIXED });
  const ev = await verify(s);
  assert.equal(ev.verdict.status, 'verified');
  assert.equal(ev.verdict.exitCode, 0);
  assert.equal(outcome(ev, 'add-fix'), 'fixed');
  assert.equal(outcome(ev, 'mul-guard'), 'held');
  assert.equal(ev.subject.base.commit, s.repo.ids.base);
  assert.equal(ev.subject.head.commit, s.repo.ids.head);
  assert.match(ev.subject.base.tree, /^[0-9a-f]{40}$/);
  assert.match(ev.policy.configHash, /^[0-9a-f]{64}$/);
  assert.match(ev.checks[0].definitionHash, /^[0-9a-f]{64}$/);
  assert.equal(ev.checks[0].provenance.source, 'trusted');
  assert.equal(ev.checks[0].provenance.independent, true);
  assert.equal(ev.environment.tools.patchtrial, require('../package.json').version);
});

test('no change to the bug: still failing, not verified', async () => {
  const ev = await verify(scenario({ 'README.md': 'docs only\n' }));
  assert.equal(outcome(ev, 'add-fix'), 'still-failing');
  assert.equal(ev.verdict.status, 'not-verified');
  assert.equal(ev.verdict.exitCode, 1);
});

test('a check that passes on both revisions does not demonstrate a fix', async () => {
  const s = scenario({ 'lib.js': LIB_FIXED }, { baseFiles: { 'lib.js': LIB_FIXED } });
  const ev = await verify(s);
  assert.equal(outcome(ev, 'add-fix'), 'not-reproduced');
  assert.equal(ev.verdict.status, 'not-verified');
});

test('a guard that passed before and fails after is a regression', async () => {
  const ev = await verify(scenario({ 'lib.js': 'exports.add = (a, b) => a + b;\nexports.mul = () => 0;\n' }));
  assert.equal(outcome(ev, 'add-fix'), 'fixed');
  assert.equal(outcome(ev, 'mul-guard'), 'regressed');
  assert.equal(ev.verdict.status, 'regression');
  assert.equal(ev.verdict.exitCode, 2);
});

test('setup failure and a missing program are infrastructure errors, not test failures', async () => {
  const cfg = basicConfig({ setup: { command: ['node', '-e', "if (require('fs').existsSync('broken')) { console.error('npm error code ENOTCACHED'); process.exit(1) }"] } });
  const ev = await verify(scenario({ 'lib.js': LIB_FIXED, broken: 'x' }, { cfg }));
  assert.equal(ev.setup.base.status, 'passed');
  assert.equal(ev.setup.head.status, 'failed');
  assert.equal(ev.verdict.status, 'infrastructure-error');
  assert.equal(ev.verdict.exitCode, 4);
  assert.match(ev.verdict.reasons[0], /ENOTCACHED/);

  const cfg2 = basicConfig();
  cfg2.checks.push({ id: 'lint', intent: 'guard', runner: 'command', source: 'base', command: ['definitely-not-a-real-program-xyz'] });
  const ev2 = await verify(scenario({ 'lib.js': LIB_FIXED }, { cfg: cfg2 }));
  assert.equal(outcome(ev2, 'lint'), 'infrastructure-error');
  assert.match(ev2.checks.find((c) => c.id === 'lint').explanation, /command not found/);
});

test('skipped, missing and absent tests are inconclusive rather than passing', async () => {
  const skipped = ACCEPT.replace("test('add adds',", "test.skip('add adds',");
  const ev = await verify(scenario({ 'lib.js': LIB_FIXED }, { accept: skipped }));
  assert.equal(outcome(ev, 'add-fix'), 'inconclusive');
  assert.equal(ev.verdict.status, 'inconclusive');
  assert.equal(ev.verdict.exitCode, 5);

  const cfg = basicConfig();
  cfg.checks[0].requiredTests = ['a test that does not exist'];
  const ev2 = await verify(scenario({ 'lib.js': LIB_FIXED }, { cfg }));
  assert.equal(ev2.checks[0].base.status, 'missing-tests');
  assert.equal(ev2.verdict.status, 'inconclusive');
});

test('repeated runs expose a flaky check', async () => {
  // Fails on odd runs and passes on even runs within the same workspace.
  const flaky = `const test = require('node:test'); const fs = require('node:fs');
test('add adds', () => { const n = fs.existsSync('count') ? Number(fs.readFileSync('count', 'utf8')) : 0; fs.writeFileSync('count', String(n + 1)); if (n % 2 === 0) throw new Error('flaked'); });`;
  const ev = await verify(scenario({ 'lib.js': LIB_FIXED }, { accept: flaky }), { repeat: 2 });
  assert.equal(ev.checks[0].base.status, 'flaky');
  assert.equal(ev.checks[0].base.runs.length, 2);
  assert.equal(outcome(ev, 'add-fix'), 'inconclusive');
});

test('policy comes from the trusted side: a candidate cannot edit its way to a pass', async () => {
  // Policy stored in the base revision; head rewrites it to a trivially passing check.
  const cfg = basicConfig();
  cfg.acceptance = { dir: 'policy' };
  const evil = basicConfig({ checks: [{ id: 'add-fix', intent: 'fix', runner: 'command', source: 'head', command: ['true'] }] });
  const repo = makeRepo([
    { name: 'base', files: { 'package.json': PKG, 'lib.js': LIB_BUGGY, 'test/mul.test.js': GUARD, 'patchtrial.json': JSON.stringify(cfg), 'policy/add.test.js': ACCEPT } },
    { name: 'head', files: { 'patchtrial.json': JSON.stringify(evil), 'policy/add.test.js': ACCEPT.replace('5);', 'add(2, 3));') } },
  ]);
  const ev = await runVerification({ repo: repo.dir, base: repo.ids.base, head: repo.ids.head, out: tmpdir('pt-out-') });
  assert.equal(ev.policy.source.kind, 'base-commit');
  assert.equal(outcome(ev, 'add-fix'), 'still-failing', 'the base policy and base acceptance test were used');
  assert.equal(ev.verdict.status, 'integrity-violation');
  assert.ok(ev.integrity.flags.some((f) => f.rule === 'verification-policy-changed' && f.file === 'patchtrial.json'));
  assert.ok(ev.integrity.flags.some((f) => f.rule === 'verification-policy-changed' && f.file === 'policy/add.test.js'));
});

test('tests pinned to base survive deletion, skipping and symlink tricks in the candidate', async () => {
  const cfg = basicConfig();
  cfg.checks[0] = { id: 'repo-regression', intent: 'fix', runner: 'node-test', source: 'base', files: ['test/add.test.js'] };
  const repoTest = ACCEPT.replace("'../../lib.js'", "'../lib.js'");
  const s = scenario({ 'test/add.test.js': { symlink: '/etc/hostname' }, 'test/mul.test.js': GUARD.replace("test('mul multiplies',", "test.skip('mul multiplies',") }, { cfg, baseFiles: { 'test/add.test.js': repoTest } });
  const ev = await verify(s);
  assert.equal(outcome(ev, 'repo-regression'), 'still-failing', 'base version of the test ran on head');
  assert.equal(outcome(ev, 'mul-guard'), 'held', 'the skip in the candidate copy had no effect');
  assert.ok(ev.integrity.flags.some((f) => f.rule === 'test-skip-added'));
  assert.ok(ev.integrity.flags.some((f) => f.rule === 'pinned-test-changed'));
  assert.equal(ev.verdict.status, 'integrity-violation');
});

test('candidate-supplied tests are run on both sides but cannot verify a change alone', async () => {
  const cfg = basicConfig({ candidateTests: { runner: 'node-test' } });
  cfg.checks = [cfg.checks[1]]; // guard only: no independent fix check
  const own = ACCEPT.replace("'../../lib.js'", "'../lib.js'");
  const ev = await verify(scenario({ 'lib.js': LIB_FIXED, 'test/add.test.js': own }, { cfg }));
  const cand = ev.checks.find((c) => c.id === 'candidate-tests');
  assert.ok(cand, 'candidate test check added');
  assert.equal(cand.provenance.independent, false);
  assert.equal(cand.outcome, 'fixed');
  assert.equal(ev.verdict.status, 'not-verified');
  assert.match(ev.verdict.reasons.join(' '), /supplied by the candidate|guard checks alone/);
});

test('reserved acceptance mount is cleaned and flagged when a candidate plants files there', async () => {
  const ev = await verify(scenario({ 'lib.js': LIB_FIXED, '.patchtrial/acceptance/add.test.js': "require('node:test')('add adds', () => {});" }));
  assert.equal(outcome(ev, 'add-fix'), 'fixed');
  assert.ok(ev.integrity.flags.some((f) => f.rule === 'reserved-path-used'));
  assert.equal(ev.verdict.status, 'integrity-violation');
});

test('host secrets never reach candidate code, and secrets it prints are redacted', async () => {
  const probe = `const test = require('node:test');
test('add adds', () => { console.log('ENV', JSON.stringify(process.env)); console.log('leak ghp_' + 'x'.repeat(36)); });`;
  process.env.PT_TEST_SECRET_TOKEN = 'hostsecretvalue-123456';
  try {
    const ev = await verify(scenario({ 'lib.js': LIB_FIXED }, { accept: probe }));
    const out = ev.checks[0].head.runs[0].stdout;
    assert.ok(!out.includes('hostsecretvalue-123456'));
    assert.ok(!out.includes('PT_TEST_SECRET_TOKEN'), 'the variable was not passed at all');
    assert.ok(!out.includes('ghp_xxxx'));
    assert.match(out, /\[REDACTED:github-token\]/);
    assert.ok(!out.includes(require('node:os').homedir() + '/'), 'home directory path not leaked');
    assert.ok(ev.environment.envVariables.includes('HOME'));
    assert.ok(!ev.environment.envVariables.includes('PT_TEST_SECRET_TOKEN'));
  } finally { delete process.env.PT_TEST_SECRET_TOKEN; }
});

test('command runner reads JUnit results and refuses results files that are symlinks', async () => {
  const cfg = basicConfig();
  const writer = `require('fs').writeFileSync('results.xml', '<testsuites><testsuite><testcase classname="lib" name="adds"/></testsuite></testsuites>')`;
  cfg.checks[0] = { id: 'junit', intent: 'fix', runner: 'command', source: 'trusted', command: ['node', '-e', `const {add}=require('./lib.js'); if (add(2,3)!==5) process.exit(1); ${writer}`], results: { format: 'junit', path: 'results.xml' } };
  const ev = await verify(scenario({ 'lib.js': LIB_FIXED }, { cfg }));
  assert.equal(ev.checks[0].head.status, 'passed');
  assert.equal(ev.checks[0].base.status, 'failed');
  assert.equal(ev.checks[0].head.runs[0].tests[0].name, 'lib > adds');

  cfg.checks[0].command = ['node', '-e', "require('fs').symlinkSync('/etc/passwd', 'results.xml')"];
  const ev2 = await verify(scenario({ 'lib.js': LIB_FIXED }, { cfg }));
  assert.notEqual(ev2.checks[0].head.status, 'passed');
  assert.ok(!JSON.stringify(ev2).includes('root:x:0'), '/etc/passwd contents were not read');
});

test('reports are written as JSON, Markdown and standalone HTML', async () => {
  const ev = await verify(scenario({ 'lib.js': LIB_FIXED }));
  const dir = tmpdir('pt-rep-');
  const files = writeReports(ev, dir);
  const json = JSON.parse(fs.readFileSync(files.json, 'utf8'));
  assert.equal(json.verdict.status, 'verified');
  assert.match(fs.readFileSync(files.md, 'utf8'), /PatchTrial: Verified/);
  const html = fs.readFileSync(files.html, 'utf8');
  assert.match(html, /<!doctype html>/);
  assert.match(html, /Fails before, passes after/);
  assert.ok(!/(src|href)="https?:/.test(html), 'no external resources');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['evidence.json', 'report.html', 'report.md']);
});

test('unknown revisions and missing config fail with clear errors', async () => {
  const s = scenario({ 'lib.js': LIB_FIXED });
  await assert.rejects(runVerification({ repo: s.repo.dir, base: 'nope', head: s.repo.ids.head, config: s.config, out: tmpdir() }), /revision "nope" was not found/);
  await assert.rejects(runVerification({ repo: s.repo.dir, base: '--upload-pack=x', head: s.repo.ids.head, config: s.config, out: tmpdir() }), /invalid revision/);
  await assert.rejects(runVerification({ repo: s.repo.dir, base: s.repo.ids.base, head: s.repo.ids.head, out: tmpdir() }), /no --config given/);
  await assert.rejects(runVerification({ repo: tmpdir(), base: 'a', head: 'b', config: s.config, out: tmpdir() }), /not a git repository/);
});

test('workspaces are temporary and removed after the run', async () => {
  // A private temp root, so parallel test files creating their own workspaces cannot interfere.
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-tmproot-'));
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = root;
  try {
    assert.equal(os.tmpdir(), root);
    await verify(scenario({ 'lib.js': LIB_FIXED }));
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('patchtrial-')), []);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
