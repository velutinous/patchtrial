'use strict';
// Timeouts, cancellation, process-tree cleanup and output limits.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runVerification } = require('../src/engine');
const { runSandboxed, buildEnv } = require('../src/sandbox');
const { makeRepo, writeConfig, tmpdir, LIB_BUGGY, LIB_FIXED, GUARD, basicConfig } = require('./helpers');

const HANG = `const test = require('node:test');
test('add adds', () => new Promise(() => { setInterval(() => {}, 1000); }));`;

function setup(accept, cfgOver = {}) {
  const repo = makeRepo([
    { name: 'base', files: { 'package.json': '{}', 'lib.js': LIB_BUGGY, 'test/mul.test.js': GUARD } },
    { name: 'head', files: { 'lib.js': LIB_FIXED } },
  ]);
  const cfg = basicConfig(cfgOver);
  cfg.checks[0].timeoutMs = 1500;
  const config = writeConfig(cfg, { 'acceptance/add.test.js': accept });
  return { repo, config };
}

test('a hanging check is killed at its timeout and reported as inconclusive', async () => {
  const s = setup(HANG);
  const t0 = Date.now();
  const ev = await runVerification({ repo: s.repo.dir, base: s.repo.ids.base, head: s.repo.ids.head, config: s.config, out: tmpdir() });
  const elapsed = Date.now() - t0;
  const c = ev.checks[0];
  assert.equal(c.base.status, 'timeout');
  assert.equal(c.head.status, 'timeout');
  assert.equal(c.base.runs[0].timedOut, true);
  assert.equal(c.outcome, 'inconclusive');
  assert.equal(ev.verdict.status, 'inconclusive');
  assert.ok(elapsed < 20000, `took ${elapsed} ms`);
});

test('the whole process group is killed, including background children', async () => {
  const dir = tmpdir();
  const marker = path.join(dir, 'alive');
  fs.writeFileSync(path.join(dir, 'child.js'), `setInterval(() => require('fs').writeFileSync(${JSON.stringify(marker)}, String(Date.now())), 100);`);
  fs.writeFileSync(path.join(dir, 'parent.js'), `require('child_process').spawn(process.execPath, ['child.js'], { stdio: 'ignore' }); setInterval(() => {}, 1000);`);
  const r = await runSandboxed({ argv: ['node', 'parent.js'], cwd: dir, env: buildEnv({ home: dir, tmp: dir }), timeoutMs: 800 });
  assert.equal(r.timedOut, true, r.stderr);
  assert.ok(fs.existsSync(marker), 'the background child started');
  await new Promise((res) => setTimeout(res, 2600));
  const t1 = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : null;
  await new Promise((res) => setTimeout(res, 600));
  const t2 = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : null;
  assert.equal(t1, t2, 'grandchild process is still writing after the timeout');
});

test('cancellation stops a run promptly and yields exit code 130', async () => {
  const s = setup(HANG);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 400);
  const t0 = Date.now();
  const cfgPath = s.config;
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.checks[0].timeoutMs = 60000;
  fs.writeFileSync(cfgPath, JSON.stringify(cfg));
  const ev = await runVerification({ repo: s.repo.dir, base: s.repo.ids.base, head: s.repo.ids.head, config: cfgPath, out: tmpdir(), signal: ac.signal });
  assert.ok(Date.now() - t0 < 15000);
  assert.equal(ev.verdict.status, 'cancelled');
  assert.equal(ev.verdict.exitCode, 130);
});

test('output beyond the limit is discarded and the truncation is recorded', async () => {
  const dir = tmpdir();
  const r = await runSandboxed({ argv: ['node', '-e', "process.stdout.write('x'.repeat(200000))"], cwd: dir, env: buildEnv({ home: dir, tmp: dir }), timeoutMs: 10000, maxOutputBytes: 1000 });
  assert.ok(r.stdout.startsWith('x'.repeat(1000)));
  assert.match(r.stdout, /199000 further bytes of output were discarded/);
});

test('candidate environment is built from scratch', () => {
  process.env.PT_SECRET_PASSWORD = 'nope-nope-nope';
  try {
    const env = buildEnv({ home: '/h', tmp: '/t', pass: ['PT_ALLOWED'], set: { FEATURE: '1' } });
    assert.equal(env.PT_SECRET_PASSWORD, undefined);
    assert.equal(env.GITHUB_TOKEN, undefined);
    assert.equal(env.HOME, '/h');
    assert.equal(env.TZ, 'UTC');
    assert.equal(env.CI, 'true');
    assert.equal(env.FEATURE, '1');
  } finally { delete process.env.PT_SECRET_PASSWORD; }
});
