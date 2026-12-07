#!/usr/bin/env node
'use strict';
// Builds the demo git repository with fixed authors and dates, so every machine
// gets the same commit IDs. Usage: node build-repo.js <target-dir>
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const here = __dirname;
const target = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'patchtrial-demo-shop'));

function git(args, date) {
  return execFileSync('git', args, {
    cwd: target, encoding: 'utf8',
    env: {
      PATH: process.env.PATH, HOME: target, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'Demo Maintainer', GIT_AUTHOR_EMAIL: 'maintainer@example.invalid',
      GIT_COMMITTER_NAME: 'Demo Maintainer', GIT_COMMITTER_EMAIL: 'maintainer@example.invalid',
      GIT_AUTHOR_DATE: date || '2026-01-01T09:00:00Z', GIT_COMMITTER_DATE: date || '2026-01-01T09:00:00Z',
    },
  }).trim();
}

function copyTree(from, to) {
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, ent.name); const d = path.join(to, ent.name);
    if (ent.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyTree(s, d); } else fs.copyFileSync(s, d);
  }
}

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
git(['init', '-q', '-b', 'main']);
git(['config', 'core.autocrlf', 'false']);

// Commit 1: the shop without the regression test.
copyTree(path.join(here, 'app'), target);
fs.rmSync(path.join(target, 'test', 'discount.test.js'));
git(['add', '-A']);
git(['commit', '-q', '-m', 'Basket page with SAVE10 discount codes'], '2026-01-01T09:00:00Z');
// Commit 2: the bug report's failing regression test lands on main.
fs.copyFileSync(path.join(here, 'app', 'test', 'discount.test.js'), path.join(target, 'test', 'discount.test.js'));
git(['add', '-A']);
git(['commit', '-q', '-m', 'Add failing regression test for issue #12'], '2026-01-02T09:00:00Z');

const scenarios = [];
const names = fs.readdirSync(path.join(here, 'candidates')).sort();
let minute = 0;
for (const name of names) {
  const dir = path.join(here, 'candidates', name);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  git(['checkout', '-q', '-B', meta.branch, 'main']);
  copyTree(path.join(dir, 'files'), target);
  for (const del of meta.delete || []) fs.rmSync(path.join(target, del));
  git(['add', '-A']);
  git(['commit', '-q', '-m', meta.message], `2026-01-03T10:${String(minute++).padStart(2, '0')}:00Z`);
  scenarios.push({ name, ...meta, commit: git(['rev-parse', 'HEAD']) });
}
git(['checkout', '-q', 'main']);
const base = git(['rev-parse', 'main']);
fs.writeFileSync(path.join(target, '.git', 'patchtrial-scenarios.json'), JSON.stringify({ base, scenarios }, null, 2));
if (require.main === module) {
  console.log(`demo repository: ${target}`);
  console.log(`main (base) ${base}`);
  for (const s of scenarios) console.log(`${s.branch.padEnd(28)} ${s.commit}  expect ${s.expect}`);
}
module.exports = { target, base, scenarios };
