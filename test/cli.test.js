'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { makeRepo, writeConfig, tmpdir, LIB_BUGGY, LIB_FIXED, ACCEPT, GUARD, basicConfig } = require('./helpers');

const BIN = path.join(__dirname, '..', 'bin', 'patchtrial.js');
const cli = (args, opts = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', ...opts });

test('version, help and usage errors use documented exit codes', () => {
  assert.equal(cli(['--version']).stdout.trim(), require('../package.json').version);
  const help = cli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Exit codes/);
  assert.equal(cli([]).status, 64);
  assert.equal(cli(['frobnicate']).status, 64);
  const r = cli(['run', '--repo', '.']);
  assert.equal(r.status, 64);
  assert.match(r.stderr, /--base and --head are required/);
  assert.equal(cli(['run', '--bogus', 'x']).status, 64);
  assert.equal(cli(['run', '--repeat', '0', '--base', 'a', '--head', 'b']).status, 64);
});

test('run prints machine-readable JSON and exits with the verdict code', () => {
  const repo = makeRepo([
    { name: 'base', files: { 'package.json': '{}', 'lib.js': LIB_BUGGY, 'test/mul.test.js': GUARD } },
    { name: 'fixed', files: { 'lib.js': LIB_FIXED } },
  ]);
  const config = writeConfig(basicConfig(), { 'acceptance/add.test.js': ACCEPT });
  const out = tmpdir();
  const r = cli(['run', '--repo', repo.dir, '--base', repo.ids.base, '--head', repo.ids.fixed, '--config', config, '--out', out, '--json', '--quiet']);
  assert.equal(r.status, 0, r.stderr);
  const ev = JSON.parse(r.stdout);
  assert.equal(ev.verdict.status, 'verified');
  assert.equal(r.stderr, '');
  const r2 = cli(['run', '--repo', repo.dir, '--base', repo.ids.base, '--head', repo.ids.base, '--config', config, '--out', tmpdir(), '--format', 'json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /NOT VERIFIED \(exit 1\)/);

  // Re-render and comment from stored evidence.
  const md = cli(['comment', path.join(out, 'evidence.json')]);
  assert.equal(md.status, 0);
  assert.match(md.stdout, /## ✅ PatchTrial: Verified/);
  const dest = tmpdir();
  assert.equal(cli(['report', path.join(out, 'evidence.json'), '--out', dest]).status, 0);
  assert.ok(fs.existsSync(path.join(dest, 'report.html')));
  fs.writeFileSync(path.join(dest, 'bad.json'), '{"schemaVersion":1}');
  assert.equal(cli(['comment', path.join(dest, 'bad.json')]).status, 64);
});

test('init writes a starter policy that validates', () => {
  const dir = tmpdir();
  assert.equal(cli(['init', '--dir', dir]).status, 0);
  const v = cli(['validate-config', path.join(dir, 'patchtrial.json')]);
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /2 check\(s\)/);
  assert.equal(cli(['init', '--dir', dir]).status, 64, 'refuses to overwrite');
  fs.writeFileSync(path.join(dir, 'bad.json'), '{"version":1,"checks":[]}');
  const bad = cli(['validate-config', path.join(dir, 'bad.json')]);
  assert.equal(bad.status, 64);
  assert.match(bad.stderr, /checks must be a non-empty array/);
});
