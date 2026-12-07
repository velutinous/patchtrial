'use strict';
// Docker isolation. Runs where a Docker daemon is reachable (GitHub-hosted Linux
// runners have one). CI sets PATCHTRIAL_REQUIRE_DOCKER=1 so a missing daemon
// fails the job instead of silently skipping.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runVerification } = require('../src/engine');
const { dockerAvailable } = require('../src/sandbox');
const { makeRepo, writeConfig, tmpdir, LIB_BUGGY, LIB_FIXED, ACCEPT, GUARD, basicConfig } = require('./helpers');

const available = !!dockerAvailable();
if (!available && process.env.PATCHTRIAL_REQUIRE_DOCKER === '1') {
  test('docker daemon is required in this environment', () => { assert.fail('PATCHTRIAL_REQUIRE_DOCKER=1 but no Docker daemon is reachable'); });
}
const skip = available ? false : 'no Docker daemon reachable here';

const PROBE = `const test = require('node:test');
const assert = require('node:assert');
const { add } = require('../../lib.js');
test('add adds', () => { assert.strictEqual(add(2, 3), 5); });
test('no network in the container', async () => {
  await assert.rejects(fetch('https://example.com', { signal: AbortSignal.timeout(5000) }));
});
test('no host secrets and a read-only root', () => {
  assert.strictEqual(process.env.PT_DOCKER_SECRET_TOKEN, undefined);
  assert.throws(() => require('fs').writeFileSync('/etc/patchtrial-probe', 'x'));
});`;

test('docker isolation: same verdict, no network, no secrets, read-only root', { skip, timeout: 600000 }, async () => {
  process.env.PT_DOCKER_SECRET_TOKEN = 'do-not-leak-1234567';
  try {
    const repo = makeRepo([
      { name: 'base', files: { 'package.json': '{"name":"fixture","private":true}', 'lib.js': LIB_BUGGY, 'test/mul.test.js': GUARD } },
      { name: 'head', files: { 'lib.js': LIB_FIXED } },
    ]);
    const cfg = basicConfig({ isolation: 'docker', setup: { command: ['npm', 'install', '--no-audit', '--no-fund', '--ignore-scripts'] } });
    cfg.checks[0].requiredTests = ['add adds', 'no network in the container', 'no host secrets and a read-only root'];
    cfg.checks[0].timeoutMs = 120000;
    const config = writeConfig(cfg, { 'acceptance/add.test.js': PROBE });
    const ev = await runVerification({ repo: repo.dir, base: repo.ids.base, head: repo.ids.head, config, out: tmpdir() });
    assert.equal(ev.environment.isolation, 'docker');
    assert.equal(ev.setup.head.status, 'passed', ev.setup.head.stderr);
    const c = ev.checks[0];
    const headTests = Object.fromEntries(c.head.runs[0].tests.map((t) => [t.name, t.status]));
    assert.deepEqual(headTests, { 'add adds': 'passed', 'no network in the container': 'passed', 'no host secrets and a read-only root': 'passed' }, c.head.runs[0].stdout);
    assert.equal(c.outcome, 'fixed');
    assert.equal(ev.verdict.status, 'verified');
    assert.ok(!JSON.stringify(ev).includes('do-not-leak-1234567'));
  } finally { delete process.env.PT_DOCKER_SECRET_TOKEN; }
});
