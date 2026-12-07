'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** Stable JSON: object keys sorted, so hashes do not depend on key order. */
function stableStringify(value) {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

/**
 * Convert a glob to a RegExp. Supports **, *, ?, {a,b} and character classes.
 * Paths are always matched with forward slashes.
 */
function globToRegExp(glob) {
  let re = '';
  let i = 0;
  let inGroup = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // "**/" matches zero or more directories
        if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 3; continue; }
        re += '.*'; i += 2; continue;
      }
      re += '[^/]*'; i++; continue;
    }
    if (c === '?') { re += '[^/]'; i++; continue; }
    if (c === '{') { inGroup++; re += '(?:'; i++; continue; }
    if (c === '}' && inGroup) { inGroup--; re += ')'; i++; continue; }
    if (c === ',' && inGroup) { re += '|'; i++; continue; }
    if (c === '[') {
      const end = glob.indexOf(']', i);
      if (end > i) { re += glob.slice(i, end + 1).replace(/^\[!/, '[^'); i = end + 1; continue; }
    }
    re += c.replace(/[.+^$()|\\]/g, '\\$&');
    i++;
  }
  return new RegExp('^' + re + '$');
}

function matchesAny(file, globs) {
  const f = file.replace(/\\/g, '/');
  return globs.some((g) => globToRegExp(g).test(f));
}

function listFiles(root) {
  const out = [];
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name === '.git') continue;
        walk(p);
      } else if (ent.isFile()) out.push(path.relative(root, p).split(path.sep).join('/'));
    }
  })(root);
  return out.sort();
}

/** Content hash of a directory tree (file names + contents), excluding node_modules and .git. */
function treeHash(root) {
  const h = crypto.createHash('sha256');
  for (const f of listFiles(root)) {
    h.update(f + '\0');
    h.update(sha256(fs.readFileSync(path.join(root, f))) + '\n');
  }
  return h.digest('hex');
}

/** Resolve rel inside root; throw if it escapes root (absolute paths, .., symlink tricks are checked by caller). */
function safeJoin(root, rel) {
  const target = path.resolve(root, rel);
  const r = path.resolve(root);
  if (target !== r && !target.startsWith(r + path.sep)) {
    throw new Error(`path escapes its root: ${rel}`);
  }
  return target;
}

function truncate(str, max) {
  if (str.length <= max) return str;
  return str.slice(0, max) + `\n…[truncated ${str.length - max} characters]`;
}

module.exports = { sha256, stableStringify, globToRegExp, matchesAny, listFiles, treeHash, safeJoin, truncate };
