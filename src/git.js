'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

class GitError extends Error {
  constructor(message) { super(message); this.name = 'GitError'; }
}

// Git runs with a scrubbed environment so that user/system config (hooks,
// textconv, external diff drivers, credential helpers) cannot run code.
function gitEnv() {
  return {
    PATH: process.env.PATH || '/usr/bin:/bin',
    HOME: process.env.HOME || '/tmp',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  };
}

function git(repo, args, opts = {}) {
  const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'diff.external=', '-c', 'core.fsmonitor=false', '-C', repo, ...args], {
    env: gitEnv(), encoding: opts.encoding === null ? null : 'utf8', maxBuffer: 512 * 1024 * 1024,
  });
  if (r.error) throw new GitError(`git ${args[0]} failed: ${r.error.message}`);
  if (r.status !== 0 && !opts.allowFail) {
    const err = (r.stderr || '').toString().trim();
    throw new GitError(`git ${args.join(' ')} failed (${r.status}): ${err}`);
  }
  return opts.allowFail ? r : r.stdout;
}

function resolveCommit(repo, ref) {
  if (typeof ref !== 'string' || !ref || ref.startsWith('-')) throw new GitError(`invalid revision "${ref}"`);
  const r = git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowFail: true });
  if (r.status !== 0) throw new GitError(`revision "${ref}" was not found in ${path.basename(repo)}`);
  const commit = r.stdout.trim();
  const tree = git(repo, ['rev-parse', `${commit}^{tree}`]).trim();
  const subject = git(repo, ['log', '-1', '--format=%s', commit]).trim();
  return { ref, commit, tree, subject };
}

/** Export a commit's tree into dir (no .git, no hooks, nothing shared with the source repo). */
function exportTree(repo, commit, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const tar = git(repo, ['archive', '--format=tar', commit], { encoding: null });
  const r = spawnSync('tar', ['-x', '--no-same-owner', '--no-same-permissions', '-C', dir], { input: tar, maxBuffer: 1 });
  if (r.status !== 0) throw new GitError(`could not extract ${commit.slice(0, 12)}: ${(r.stderr || '').toString()}`);
}

function readFileAt(repo, commit, file) {
  const r = git(repo, ['show', `${commit}:${file}`], { allowFail: true, encoding: null });
  if (r.status !== 0) return null;
  return r.stdout;
}

function listFilesAt(repo, commit, prefix) {
  const out = git(repo, ['ls-tree', '-r', '--name-only', commit, '--', prefix || '.']);
  return out.split('\n').filter(Boolean);
}

/** Name-status diff with rename detection. */
function diffNameStatus(repo, base, head) {
  const out = git(repo, ['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-M', '-z', base, head]);
  const parts = out.split('\0').filter((x) => x !== '');
  const files = [];
  for (let i = 0; i < parts.length;) {
    const status = parts[i++];
    if (status.startsWith('R') || status.startsWith('C')) {
      files.push({ status: status[0], similarity: Number(status.slice(1)) || null, from: parts[i++], path: parts[i++] });
    } else {
      files.push({ status, path: parts[i++] });
    }
  }
  return files;
}

/** Unified diff (no context) for given paths: returns { [path]: { added: [{line, text}], removed: [{line, text}] } } */
function diffLines(repo, base, head, paths) {
  if (!paths.length) return {};
  const out = git(repo, ['diff', '--no-ext-diff', '--no-textconv', '-U0', '-M', base, head, '--', ...paths]);
  const result = {};
  let cur = null; let oldLn = 0; let newLn = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('diff --git ')) { cur = null; continue; }
    if (line.startsWith('+++ ')) {
      const p = line.slice(4);
      const name = p === '/dev/null' ? null : p.replace(/^b\//, '');
      if (name) { cur = result[name] || (result[name] = { added: [], removed: [] }); }
      continue;
    }
    if (line.startsWith('--- ')) {
      const p = line.slice(4);
      if (p !== '/dev/null') { const name = p.replace(/^a\//, ''); cur = result[name] || (result[name] = { added: [], removed: [] }); }
      continue;
    }
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (m) { oldLn = Number(m[1]); newLn = Number(m[2]); continue; }
    if (!cur) continue;
    if (line.startsWith('+')) cur.added.push({ line: newLn++, text: line.slice(1) });
    else if (line.startsWith('-')) cur.removed.push({ line: oldLn++, text: line.slice(1) });
  }
  return result;
}

function remoteUrl(repo) {
  const r = git(repo, ['config', '--get', 'remote.origin.url'], { allowFail: true });
  if (r.status !== 0) return null;
  // Strip credentials from URLs like https://user:token@host/x.git
  return r.stdout.trim().replace(/^(https?:\/\/)[^@/]+@/, '$1');
}

function gitVersion() {
  const r = spawnSync('git', ['--version'], { encoding: 'utf8', env: gitEnv() });
  return r.status === 0 ? r.stdout.trim().replace(/^git version /, '') : null;
}

function isRepo(dir) {
  const r = git(dir, ['rev-parse', '--git-dir'], { allowFail: true });
  return r.status === 0;
}

module.exports = { git, resolveCommit, exportTree, readFileAt, listFilesAt, diffNameStatus, diffLines, remoteUrl, gitVersion, isRepo, GitError };
