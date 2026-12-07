'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { runVerification } = require('../src/engine');
const { makeRepo, writeConfig, tmpdir, LIB_BUGGY, LIB_FIXED, ACCEPT, GUARD, basicConfig } = require('./helpers');

test('two runs of the same inputs give identical outcomes and identical input hashes', async () => {
  const repo = makeRepo([
    { name: 'base', files: { 'package.json': '{}', 'lib.js': LIB_BUGGY, 'test/mul.test.js': GUARD } },
    { name: 'head', files: { 'lib.js': LIB_FIXED } },
  ]);
  const config = writeConfig(basicConfig(), { 'acceptance/add.test.js': ACCEPT });
  const run = () => runVerification({ repo: repo.dir, base: repo.ids.base, head: repo.ids.head, config, out: tmpdir() });
  const a = await run(); const b = await run();
  const pick = (ev) => ({
    verdict: ev.verdict.status,
    outcomes: ev.checks.map((c) => [c.id, c.outcome, c.base.status, c.head.status, c.definitionHash]),
    tests: ev.checks.map((c) => c.tests),
    ws: [ev.subject.base.workspaceHash, ev.subject.head.workspaceHash],
    config: ev.policy.configHash, env: ev.environment.environmentHash,
    commits: [ev.subject.base.commit, ev.subject.head.commit],
  });
  assert.deepEqual(pick(a), pick(b));
  assert.notEqual(a.runId, b.runId);
});

test('the demo repository builds with the same commit IDs every time', () => {
  const script = path.join(__dirname, '..', 'examples', 'demo-shop', 'build-repo.js');
  const ids = () => {
    const dir = tmpdir('pt-demo-');
    execFileSync(process.execPath, [script, dir], { encoding: 'utf8' });
    return JSON.parse(fs.readFileSync(path.join(dir, '.git', 'patchtrial-scenarios.json'), 'utf8'));
  };
  const first = ids(); const second = ids();
  assert.equal(first.base, second.base);
  assert.deepEqual(first.scenarios.map((s) => s.commit), second.scenarios.map((s) => s.commit));
  assert.equal(first.scenarios.length, 5);
});
