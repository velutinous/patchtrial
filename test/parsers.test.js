'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseTap } = require('../src/parsers/tap');
const { parseJUnit } = require('../src/parsers/junit');
const { parseJestJson } = require('../src/parsers/jest-json');
const { deriveStatus } = require('../src/runners/common');

const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');

test('TAP: nested suites, skips, todos, escaped hashes and error messages', () => {
  const { parsed, tests } = parseTap(fx('node-nested.tap'));
  assert.equal(parsed, true);
  const byName = Object.fromEntries(tests.map((t) => [t.name, t]));
  assert.equal(byName['suite A > inner pass'].status, 'passed');
  assert.equal(byName['suite A > inner fail'].status, 'failed');
  assert.match(byName['suite A > inner fail'].message, /1 !== 2/);
  assert.equal(byName['suite A > deep > deeper # hash'].status, 'passed');
  assert.equal(byName['top skip'].status, 'skipped');
  assert.equal(byName['top todo'].status, 'todo');
  assert.equal(byName['parent > child ok'].status, 'passed');
  assert.ok(!byName['suite A'], 'suites are not counted as tests when their children report');
});

test('TAP: empty or unrelated output is not parsed', () => {
  assert.equal(parseTap('hello\nworld').parsed, false);
  assert.equal(parseTap('').tests.length, 0);
});

test('JUnit: statuses, entity decoding, and no external entity expansion', () => {
  const { parsed, tests } = parseJUnit(fx('junit.xml'));
  assert.equal(parsed, true);
  assert.deepEqual(tests.map((t) => t.status), ['passed', 'failed', 'skipped', 'failed']);
  assert.equal(tests[0].name, 'cart.test.ts > totals & discounts');
  assert.equal(tests[1].name, 'cart.test.ts > rounds <half>');
  assert.match(tests[1].message, /expected 5 to be 6/);
  assert.ok(!/root:/.test(tests[1].message), 'external entity must not be resolved');
});

test('Jest JSON: assertions plus files that failed to load', () => {
  const { tests } = parseJestJson(fx('jest.json'));
  assert.deepEqual(tests.map((t) => [t.name, t.status]), [
    ['sum adds', 'passed'], ['sum handles negatives', 'failed'], ['sum later', 'skipped'], ['/w/broken.test.js (failed to run)', 'failed'],
  ]);
  assert.equal(parseJestJson('not json').parsed, false);
});

test('deriveStatus distinguishes failure, infra, timeouts, skips and missing required tests', () => {
  const proc = (o) => ({ exitCode: 0, timedOut: false, cancelled: false, spawnError: null, signal: null, ...o });
  const t = (name, status) => ({ name, status });
  assert.equal(deriveStatus({ proc: proc({}), parsed: true, tests: [t('a', 'passed')] }).status, 'passed');
  assert.equal(deriveStatus({ proc: proc({ exitCode: 1 }), parsed: true, tests: [t('a', 'failed')] }).status, 'failed');
  assert.equal(deriveStatus({ proc: proc({ spawnError: 'command not found: nope' }), parsed: false, tests: [] }).status, 'infra');
  assert.equal(deriveStatus({ proc: proc({ exitCode: 127 }), parsed: false, tests: [] }).status, 'infra');
  assert.equal(deriveStatus({ proc: proc({ timedOut: true, exitCode: null }), parsed: false, tests: [] }).status, 'timeout');
  assert.equal(deriveStatus({ proc: proc({ cancelled: true }), parsed: false, tests: [] }).status, 'cancelled');
  assert.equal(deriveStatus({ proc: proc({}), parsed: true, tests: [t('a', 'skipped')] }).status, 'skipped');
  assert.equal(deriveStatus({ proc: proc({}), parsed: true, tests: [] }).status, 'no-tests');
  assert.equal(deriveStatus({ proc: proc({}), parsed: true, tests: [t('a', 'passed')], requiredTests: ['b'] }).status, 'missing-tests');
  // A required test passing while unrelated tests fail still counts as passed for that check.
  assert.equal(deriveStatus({ proc: proc({ exitCode: 1 }), parsed: true, tests: [t('s > b', 'passed'), t('c', 'failed')], requiredTests: ['b'] }).status, 'passed');
  // Exit 0 with failures is still a failure, and is called out.
  const swallowed = deriveStatus({ proc: proc({ exitCode: 0 }), parsed: true, tests: [t('a', 'failed')] });
  assert.equal(swallowed.status, 'failed');
  assert.ok(swallowed.notes.some((n) => /swallowed/.test(n)));
  assert.equal(deriveStatus({ proc: proc({ exitCode: 3 }), parsed: false, tests: [], format: 'exit-code' }).status, 'failed');
});
