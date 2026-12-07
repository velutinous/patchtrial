'use strict';
// Minimal, dependency-free JUnit XML reader (jest-junit, vitest, Playwright, mocha-junit).
// It only understands the elements needed for results and never resolves
// entities beyond the five predefined ones, so external-entity tricks do nothing.

function decode(s) {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'amp') return '&';
    if (k === 'quot') return '"'; if (k === 'apos') return "'";
    const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
  });
}

function attrs(tag) {
  const out = {};
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(tag))) out[m[1]] = decode(m[3] !== undefined ? m[3] : m[4]);
  return out;
}

function parseJUnit(xml) {
  const text = xml.replace(/<!--[\s\S]*?-->/g, '').replace(/<!DOCTYPE[^>]*>/gi, '');
  const tests = [];
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  let m;
  while ((m = re.exec(text))) {
    const a = attrs(m[1]);
    const body = m[3] || '';
    let status = 'passed'; let message = null;
    const fail = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body);
    if (fail) {
      status = 'failed';
      const fa = attrs(fail[2]);
      const inner = (fail[3] || '').replace(/^<!\[CDATA\[|\]\]>$/g, '');
      message = (fa.message ? fa.message + '\n' : '') + decode(inner.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim();
    } else if (/<skipped\b/.test(body)) status = 'skipped';
    const name = a.classname && a.name && !a.name.startsWith(a.classname) ? `${a.classname} > ${a.name}` : (a.name || a.classname || '(unnamed)');
    tests.push({ name, status, durationMs: a.time ? Math.round(Number(a.time) * 1000) : null, message: message && message.trim(), location: a.file || null });
  }
  return { parsed: /<testsuites?\b/.test(text), tests };
}

module.exports = { parseJUnit };
