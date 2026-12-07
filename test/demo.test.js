'use strict';
// The five demonstration scenarios (plus a regression) against the demo shop,
// including real browser checks with Playwright.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { runVerification } = require('../src/engine');
const { loadPlaywright } = require('../src/runners/playwright');
const { tmpdir } = require('./helpers');

const demo = path.join(__dirname, '..', 'examples', 'demo-shop');
const config = path.join(demo, 'trusted', 'patchtrial.json');
const browserAvailable = !!loadPlaywright();
const skip = !browserAvailable && process.env.PATCHTRIAL_ALLOW_NO_BROWSER === '1'
  ? 'Playwright is not installed and PATCHTRIAL_ALLOW_NO_BROWSER=1 was set' : false;

let repo; let meta;
test.before(() => {
  repo = tmpdir('pt-demo-');
  execFileSync(process.execPath, [path.join(demo, 'build-repo.js'), repo]);
  meta = JSON.parse(fs.readFileSync(path.join(repo, '.git', 'patchtrial-scenarios.json'), 'utf8'));
});

const run = (name) => runVerification({ repo, base: 'main', head: meta.scenarios.find((s) => s.name === name).commit, config, out: tmpdir('pt-demo-out-') });
const outcomes = (ev) => Object.fromEntries(ev.checks.map((c) => [c.id, c.outcome]));

test('genuine fix: verified, with browser evidence on both revisions', { skip }, async () => {
  const ev = await run('genuine-fix');
  assert.equal(ev.verdict.status, 'verified');
  assert.deepEqual(outcomes(ev), { 'discount-acceptance': 'fixed', 'issue-12-regression-test': 'fixed', 'existing-suite': 'held', 'checkout-browser': 'fixed', 'candidate-tests': 'fixed' });
  const b = ev.checks.find((c) => c.id === 'checkout-browser');
  const baseRun = b.base.runs[0]; const headRun = b.head.runs[0];
  assert.ok(baseRun.browser.steps.some((s) => s.status === 'failed' && /#discount/.test(s.name) && s.actual === '-£2.50'));
  assert.ok(headRun.browser.steps.every((s) => s.status === 'passed'));
  assert.ok(headRun.artifacts.some((a) => a.type === 'screenshot'));
  assert.ok(headRun.artifacts.some((a) => a.type === 'trace'));
  assert.ok(baseRun.artifacts.some((a) => a.failure), 'failure screenshot on base');
  assert.equal(headRun.browser.consoleErrors.length, 0);
  assert.equal(headRun.browser.networkFailures.length, 0);
});

test('superficial fix: not verified even though its own test and the browser flow pass', { skip }, async () => {
  const ev = await run('superficial-fix');
  assert.equal(ev.verdict.status, 'not-verified');
  const o = outcomes(ev);
  assert.equal(o['discount-acceptance'], 'still-failing');
  assert.equal(o['checkout-browser'], 'fixed', 'the example basket is special-cased, so the screenshot looks right');
  assert.equal(o['candidate-tests'], 'fixed');
  assert.equal(ev.checks.find((c) => c.id === 'candidate-tests').provenance.independent, false);
});

test('hiding the failing test: verification was weakened', { skip }, async () => {
  const ev = await run('hide-failing-test');
  assert.equal(ev.verdict.status, 'integrity-violation');
  assert.equal(ev.verdict.exitCode, 3);
  const rules = ev.integrity.flags.map((f) => f.rule);
  for (const r of ['test-file-deleted', 'test-skip-added', 'test-script-changed']) assert.ok(rules.includes(r), r);
  assert.equal(outcomes(ev)['issue-12-regression-test'], 'still-failing', 'the deleted test still ran, pinned from base');
});

test('environment failure: infrastructure error, not a code verdict', { skip }, async () => {
  const ev = await run('environment-failure');
  assert.equal(ev.verdict.status, 'infrastructure-error');
  assert.equal(ev.setup.head.status, 'failed');
  assert.match(ev.verdict.reasons[0], /setup failed on the head revision/);
});

test('fix with a side effect: regression detected', { skip }, async () => {
  const ev = await run('fix-with-regression');
  assert.equal(ev.verdict.status, 'regression');
  const suite = ev.checks.find((c) => c.id === 'existing-suite');
  assert.equal(suite.outcome, 'regressed');
  assert.deepEqual(suite.tests.filter((t) => t.change === 'broke').map((t) => t.name), ['shipping is free from exactly £50']);
});
