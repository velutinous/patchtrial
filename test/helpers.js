'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function tmpdir(prefix = 'pt-test-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

/** Create a git repo with commits. commits: [{ name, files: {path: content|null}, branch? }] */
function makeRepo(commits) {
  const dir = tmpdir('pt-repo-');
  let t = 0;
  const g = (args) => execFileSync('git', args, {
    cwd: dir, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid',
      GIT_AUTHOR_DATE: `2026-01-01T00:00:${String(t).padStart(2, '0')}Z`, GIT_COMMITTER_DATE: `2026-01-01T00:00:${String(t).padStart(2, '0')}Z` },
  }).trim();
  g(['init', '-q', '-b', 'main']);
  const ids = {};
  for (const c of commits) {
    if (c.from) g(['checkout', '-q', '-B', c.branch || c.name, c.from]);
    for (const [p, content] of Object.entries(c.files || {})) {
      const abs = path.join(dir, p);
      if (content === null) { fs.rmSync(abs, { force: true }); continue; }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (typeof content === 'object' && content.symlink) { fs.rmSync(abs, { force: true }); fs.symlinkSync(content.symlink, abs); } else fs.writeFileSync(abs, content);
    }
    g(['add', '-A']);
    t++;
    g(['commit', '-q', '--allow-empty', '-m', c.name]);
    ids[c.name] = g(['rev-parse', 'HEAD']);
  }
  return { dir, ids, git: g };
}

function writeConfig(cfg, extraFiles = {}) {
  const dir = tmpdir('pt-policy-');
  fs.writeFileSync(path.join(dir, 'patchtrial.json'), JSON.stringify(cfg, null, 2));
  for (const [p, content] of Object.entries(extraFiles)) {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), content);
  }
  return path.join(dir, 'patchtrial.json');
}

const LIB_BUGGY = "exports.add = (a, b) => a - b;\nexports.mul = (a, b) => a * b;\n";
const LIB_FIXED = "exports.add = (a, b) => a + b;\nexports.mul = (a, b) => a * b;\n";
const ACCEPT = `const test = require('node:test');\nconst assert = require('node:assert');\nconst { add } = require('../../lib.js');\ntest('add adds', () => { assert.strictEqual(add(2, 3), 5); });\n`;
const GUARD = `const test = require('node:test');\nconst assert = require('node:assert');\nconst { mul } = require('../lib.js');\ntest('mul multiplies', () => { assert.strictEqual(mul(2, 3), 6); });\n`;

function basicConfig(over = {}) {
  return {
    version: 1,
    acceptance: { dir: 'acceptance' },
    checks: [
      { id: 'add-fix', intent: 'fix', runner: 'node-test', source: 'trusted', files: ['add.test.js'] },
      { id: 'mul-guard', intent: 'guard', runner: 'node-test', source: 'base', files: ['test/mul.test.js'] },
    ],
    limits: { timeoutMs: 30000 },
    ...over,
  };
}

module.exports = { tmpdir, makeRepo, writeConfig, LIB_BUGGY, LIB_FIXED, ACCEPT, GUARD, basicConfig };
