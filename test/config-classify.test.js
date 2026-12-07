'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeConfig, ConfigError } = require('../src/config');
const { classifyCheck, combineRuns, compareTests, decideVerdict } = require('../src/classify');
const { globToRegExp, matchesAny } = require('../src/util');
const { basicConfig } = require('./helpers');

test('config: a valid version-1 policy normalises with defaults', () => {
  const cfg = normalizeConfig(basicConfig());
  assert.equal(cfg.version, 1);
  assert.equal(cfg.checks.length, 2);
  assert.equal(cfg.checks[0].repeat, 1);
  assert.equal(cfg.isolation, 'process');
  assert.ok(cfg.integrity.protectedGlobs.includes('patchtrial.json'));
});

test('config: rejects unsafe or ambiguous input with precise messages', () => {
  const bad = (mut, re) => {
    const raw = basicConfig(); mut(raw);
    assert.throws(() => normalizeConfig(raw), (e) => e instanceof ConfigError && re.test(e.message));
  };
  bad((r) => { r.version = 2; }, /unsupported configuration version/);
  bad((r) => { r.surprise = 1; }, /unknown top-level key "surprise"/);
  bad((r) => { r.checks[0].files = ['../../etc/passwd']; }, /relative path without/);
  bad((r) => { r.checks[0].files = ['/etc/passwd']; }, /relative path/);
  bad((r) => { r.checks[1].id = r.checks[0].id; }, /duplicate check id/);
  bad((r) => { r.checks[0].runner = 'shell'; }, /runner must be one of/);
  bad((r) => { r.checks[0].intent = 'maybe'; }, /intent must be one of/);
  bad((r) => { r.checks[0].repeat = 50; }, /repeat/);
  bad((r) => { r.setup = { command: 'npm ci' }; }, /argv, no shell/);
  bad((r) => { r.checks.push({ id: 'c', runner: 'command', command: ['x'], results: { format: 'junit' } }); }, /results.path is required/);
  bad((r) => { delete r.acceptance; }, /acceptance.dir is not set/);
  bad((r) => { r.candidateTests = { runner: 'jest' }; }, /candidateTests/);
});

test('globs: ** spans directories, * does not, braces alternate', () => {
  assert.ok(globToRegExp('**/*.test.{js,ts}').test('a/b/c.test.ts'));
  assert.ok(globToRegExp('**/*.test.{js,ts}').test('c.test.js'));
  assert.ok(!globToRegExp('test/*.js').test('test/a/b.js'));
  assert.ok(matchesAny('.github/workflows/ci.yml', ['.github/workflows/**']));
});

test('classification: every base/head combination for fix and guard checks', () => {
  const cases = [
    ['fix', 'failed', 'passed', 'fixed'], ['fix', 'passed', 'passed', 'not-reproduced'],
    ['fix', 'failed', 'failed', 'still-failing'], ['fix', 'passed', 'failed', 'regressed'],
    ['guard', 'passed', 'passed', 'held'], ['guard', 'passed', 'failed', 'regressed'],
    ['guard', 'failed', 'failed', 'failing-on-both'], ['guard', 'failed', 'passed', 'improved'],
    ['fix', 'infra', 'passed', 'infrastructure-error'], ['fix', 'failed', 'infra', 'infrastructure-error'],
    ['fix', 'failed', 'timeout', 'inconclusive'], ['fix', 'skipped', 'passed', 'inconclusive'],
    ['fix', 'failed', 'flaky', 'inconclusive'], ['fix', 'missing-tests', 'passed', 'inconclusive'],
    ['fix', 'no-tests', 'passed', 'inconclusive'], ['guard', 'cancelled', 'passed', 'cancelled'],
  ];
  for (const [intent, b, h, want] of cases) assert.equal(classifyCheck(intent, b, h), want, `${intent} ${b}→${h}`);
});

test('repeated runs: disagreement is flaky, infra and cancellation win', () => {
  const r = (...s) => s.map((status) => ({ status }));
  assert.equal(combineRuns(r('passed', 'passed')), 'passed');
  assert.equal(combineRuns(r('passed', 'failed')), 'flaky');
  assert.equal(combineRuns(r('failed', 'infra')), 'infra');
  assert.equal(combineRuns(r('passed', 'cancelled')), 'cancelled');
  assert.equal(combineRuns(r('passed', 'timeout')), 'timeout');
});

test('test-level comparison labels fixed, broken, new and disappeared tests', () => {
  const rows = compareTests(
    [{ name: 'a', status: 'failed' }, { name: 'b', status: 'passed' }, { name: 'c', status: 'passed' }],
    [{ name: 'a', status: 'passed' }, { name: 'b', status: 'failed' }, { name: 'd', status: 'passed' }],
  );
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.name, r.change])), { a: 'fixed', b: 'broke', c: 'disappeared', d: 'new' });
});

test('verdict: precedence and independence rules', () => {
  const c = (id, intent, outcome, independent = true) => ({ id, intent, outcome, outcomeLabel: outcome, explanation: outcome, provenance: { independent } });
  assert.equal(decideVerdict([c('a', 'fix', 'fixed'), c('g', 'guard', 'held')]).status, 'verified');
  assert.equal(decideVerdict([c('a', 'fix', 'still-failing')]).status, 'not-verified');
  assert.equal(decideVerdict([c('a', 'fix', 'not-reproduced')]).status, 'not-verified');
  assert.equal(decideVerdict([c('a', 'fix', 'fixed'), c('g', 'guard', 'regressed')]).status, 'regression');
  assert.equal(decideVerdict([c('a', 'fix', 'fixed'), c('g', 'guard', 'infrastructure-error')]).status, 'infrastructure-error');
  assert.equal(decideVerdict([c('a', 'fix', 'fixed'), c('g', 'guard', 'inconclusive')]).status, 'inconclusive');
  assert.equal(decideVerdict([c('a', 'fix', 'fixed')], { blocking: [{ rule: 'test-file-deleted', message: 'x' }] }).status, 'integrity-violation');
  assert.equal(decideVerdict([c('a', 'fix', 'fixed'), c('b', 'fix', 'cancelled')]).status, 'cancelled');
  // A change cannot vouch for itself.
  const self = decideVerdict([c('cand', 'fix', 'fixed', false)]);
  assert.equal(self.status, 'not-verified');
  assert.match(self.reasons[0], /supplied by the candidate/);
  // Candidate-supplied checks never block or decide.
  assert.equal(decideVerdict([c('a', 'fix', 'fixed'), c('cand', 'fix', 'still-failing', false)]).status, 'verified');
  assert.equal(decideVerdict([c('g', 'guard', 'held')]).status, 'not-verified');
  // Pre-existing failures are reported but do not block.
  const pre = decideVerdict([c('a', 'fix', 'fixed'), c('g', 'guard', 'failing-on-both')]);
  assert.equal(pre.status, 'verified');
  assert.ok(pre.reasons.some((r) => /pre-existing/.test(r)));
});
