'use strict';
// Static detection of changes that weaken verification: deleted or renamed-away
// tests, removed test cases and assertions, new skips/only/todo, changed test
// scripts, CI or runner configuration, and changes to the verification policy.
// This is heuristic, line-based detection. LIMITATIONS lists what it can miss.

const { matchesAny } = require('./util');
const { readFileAt, diffLines } = require('./git');

const SKIP_PATTERNS = [
  [/\b(?:it|test|describe|suite|context)\.(?:skip|todo)\s*\(/, 'skips or marks a test as todo'],
  [/\b(?:it|test|describe|suite|context)\.only\s*\(/, 'uses .only, which silently excludes every other test'],
  [/\b(?:xit|xtest|xdescribe|xcontext)\s*\(/, 'disables a test (x-prefixed)'],
  [/\b(?:fit|fdescribe)\s*\(/, 'focuses a test, which excludes the others'],
  [/[{,]\s*(?:skip|todo)\s*:\s*(?:true|['"`])/, 'passes a skip/todo option to a test'],
  [/\bthis\.skip\s*\(\s*\)|\bt\.skip\s*\(|\bctx\.skip\s*\(/, 'skips a test at run time'],
  [/--test-skip-pattern|--test-name-pattern|--testPathIgnorePatterns|--passWithNoTests|--bail\s*=\s*0|--no-bail/, 'changes which tests the runner selects'],
  [/\btestPathIgnorePatterns\b|\bmodulePathIgnorePatterns\b|\bexclude\s*:\s*\[/, 'adds an exclusion to the test runner configuration'],
  [/process\.exit\s*\(\s*0\s*\)/, 'forces a successful exit'],
];
const SWALLOW_PATTERNS = [
  [/\|\|\s*true\b|\|\|\s*exit\s+0\b|;\s*exit\s+0\b/, 'swallows a failing exit status'],
  [/continue-on-error\s*:\s*true/, 'lets a CI step fail without failing the job'],
  [/if\s*:\s*(?:false|\$\{\{\s*false\s*\}\})/, 'disables a CI step or job'],
];
const SUPPRESSION = /eslint-disable|@ts-ignore|@ts-nocheck|@ts-expect-error|istanbul ignore|c8 ignore|v8 ignore/;
const TEST_DECL = /\b(?:it|test|xit|xtest|fit)(?:\.(?:each|concurrent|serial)(?:\([^)]*\))?)?\s*\(/g;
const ASSERTION = /\b(?:assert(?:\.\w+)?|expect|should|t\.(?:equal|deepEqual|ok|is|true|false|throws|assert)\w*)\s*\(/;

const SEVERITY_RANK = { info: 0, low: 1, medium: 2, high: 3 };

const LIMITATIONS = [
  'Detection reads the git diff line by line with patterns for common JavaScript/TypeScript test frameworks. It does not execute or fully parse code.',
  'Renamed helpers, generated tests, dynamic skips (for example a skip condition computed at run time) and changes hidden in dependencies or binary files can evade it.',
  'A flag is a reason for a human to look, not proof of bad intent: deleting an obsolete test or skipping a test that needs a network can be legitimate.',
  'Weakened assertions that keep the same number of lines (for example changing an exact value to a range) are not detected statically; independent checks pinned outside the candidate are the real defence.',
  'Code under test runs in the same process as the tests, so a candidate can still subvert a test at run time (for example by patching the assertion library). PatchTrial reduces this by pinning test definitions and checking required test names, but it cannot rule it out.',
];

function countMatches(text, re) {
  if (!text) return 0;
  const m = text.match(re);
  return m ? m.length : 0;
}

function parseJson(buf) {
  if (!buf) return null;
  try { return JSON.parse(buf.toString('utf8')); } catch { return null; }
}

function analyzeIntegrity({ repo, base, head, changedFiles, integrity, policyPaths = [] }) {
  const flags = [];
  const add = (f) => flags.push({ severity: 'medium', file: null, line: null, evidence: null, ...f });
  const isTest = (p) => matchesAny(p, integrity.testGlobs);
  const isProtected = (p) => matchesAny(p, integrity.protectedGlobs) || policyPaths.some((pp) => p === pp || p.startsWith(pp.replace(/\/?$/, '/')));

  for (const f of changedFiles) {
    if (f.status === 'D' && isTest(f.path)) {
      add({ rule: 'test-file-deleted', severity: 'high', file: f.path, message: `test file ${f.path} was deleted` });
    }
    if (f.status === 'R' && isTest(f.from) && !isTest(f.path)) {
      add({ rule: 'test-file-renamed-away', severity: 'high', file: f.path, message: `test file ${f.from} was renamed to ${f.path}, which no longer matches the test patterns` });
    }
    if (isProtected(f.path) || (f.from && isProtected(f.from))) {
      const policy = policyPaths.some((pp) => f.path === pp || f.path.startsWith(pp.replace(/\/?$/, '/')) || f.path === 'patchtrial.json' || f.path.startsWith('.patchtrial/'));
      const ci = f.path.startsWith('.github/workflows/');
      add({
        rule: policy ? 'verification-policy-changed' : ci ? 'ci-config-changed' : 'runner-config-changed',
        severity: policy ? 'high' : 'medium',
        file: f.path,
        message: policy ? `the candidate changes verification policy (${f.path}); the trusted copy was used instead` : `${ci ? 'CI workflow' : 'test runner configuration'} ${f.path} changed (status ${f.status})`,
      });
    }
    if (/(^|\/)__snapshots__\/|\.snap$/.test(f.path) && f.status !== 'A') {
      add({ rule: 'snapshot-changed', severity: 'medium', file: f.path, message: `stored snapshot ${f.path} was ${f.status === 'D' ? 'deleted' : 'rewritten'}; snapshot updates can accept wrong output` });
    }
  }

  // Line-level analysis of modified or added text files.
  const textual = changedFiles.filter((f) => f.status !== 'D' && /\.(?:[cm]?[jt]sx?|json|ya?ml|sh|toml)$/.test(f.path)).map((f) => f.path);
  const lines = diffLines(repo, base, head, textual);
  for (const [file, d] of Object.entries(lines)) {
    const inTest = isTest(file);
    const isWorkflowOrScript = /\.(?:ya?ml|sh|json|toml)$/.test(file);
    for (const a of d.added) {
      const text = a.text;
      if (inTest || /\.(?:json|ya?ml|toml)$/.test(file) || /config/i.test(file)) {
        for (const [re, why] of SKIP_PATTERNS) {
          if (re.test(text)) {
            const severe = !/process\.exit/.test(re.source) || inTest;
            add({ rule: 'test-skip-added', severity: severe ? 'high' : 'medium', file, line: a.line, evidence: text.trim().slice(0, 200), message: `added line ${why}` });
            break;
          }
        }
      }
      if (isWorkflowOrScript) {
        for (const [re, why] of SWALLOW_PATTERNS) {
          if (re.test(text)) { add({ rule: 'failure-swallowed', severity: 'high', file, line: a.line, evidence: text.trim().slice(0, 200), message: `added line ${why}` }); break; }
        }
      }
      if (SUPPRESSION.test(text)) {
        add({ rule: 'suppression-added', severity: 'low', file, line: a.line, evidence: text.trim().slice(0, 200), message: 'adds a lint or type-check suppression' });
      }
    }
    if (inTest) {
      const removedAsserts = d.removed.filter((r) => ASSERTION.test(r.text)).length;
      const addedAsserts = d.added.filter((r) => ASSERTION.test(r.text)).length;
      if (removedAsserts > addedAsserts) {
        add({ rule: 'assertions-removed', severity: 'medium', file, message: `${removedAsserts - addedAsserts} assertion line(s) net removed (${removedAsserts} removed, ${addedAsserts} added)` });
      }
      const before = countMatches((readFileAt(repo, base, file) || '').toString('utf8'), TEST_DECL);
      const after = countMatches((readFileAt(repo, head, file) || '').toString('utf8'), TEST_DECL);
      if (after < before) {
        add({ rule: 'test-cases-removed', severity: 'high', file, message: `test declarations dropped from ${before} to ${after}` });
      }
    }
  }

  // package.json scripts that run checks.
  const pkgChanged = changedFiles.filter((f) => /(^|\/)package\.json$/.test(f.path) && f.status !== 'D');
  for (const f of pkgChanged) {
    const b = parseJson(readFileAt(repo, base, f.from || f.path));
    const h = parseJson(readFileAt(repo, head, f.path));
    const bs = (b && b.scripts) || {}; const hs = (h && h.scripts) || {};
    for (const name of new Set([...Object.keys(bs), ...Object.keys(hs)])) {
      if (!/^(?:pre|post)?(?:test|lint|check|verify|typecheck|ci)(?::|$)/.test(name)) continue;
      if (bs[name] === hs[name]) continue;
      add({
        rule: 'test-script-changed', severity: 'high', file: f.path,
        evidence: `${JSON.stringify(bs[name] === undefined ? null : bs[name])} → ${JSON.stringify(hs[name] === undefined ? null : hs[name])}`,
        message: hs[name] === undefined ? `script "${name}" was removed` : `script "${name}" changed`,
      });
    }
  }
  return { flags, limitations: LIMITATIONS };
}

function blockingFlags(flags, failOn) {
  if (failOn === 'never') return [];
  const min = SEVERITY_RANK[failOn];
  return flags.filter((f) => SEVERITY_RANK[f.severity] >= min);
}

module.exports = { analyzeIntegrity, blockingFlags, LIMITATIONS, SEVERITY_RANK };
