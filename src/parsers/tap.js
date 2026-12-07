'use strict';
// Parser for TAP 13/14 as written by `node --test --test-reporter=tap`.
// Produces a flat list of leaf tests with full names ("suite > test").

const RESULT = /^(\s*)(not ok|ok)\b\s*(\d+)?\s*(?:-\s*)?(.*?)(?:\s+#\s*(SKIP|TODO)\b\s*(.*))?$/i;

function unquote(v) {
  v = v.trim();
  if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) {
    return v.slice(1, -1).replace(/''/g, "'").replace(/\\n/g, '\n');
  }
  return v;
}

function parseTap(text) {
  const lines = text.split(/\r?\n/);
  const entries = [];
  let sawPlanOrResult = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = RESULT.exec(line);
    if (!m) { if (/^\s*(TAP version|1\.\.\d+)/.test(line)) sawPlanOrResult = true; continue; }
    sawPlanOrResult = true;
    const indent = m[1].length;
    const entry = {
      indent,
      ok: m[2].toLowerCase() === 'ok',
      name: unquote(m[4] || '').replace(/\\#/g, '#'),
      directive: m[5] ? m[5].toUpperCase() : null,
      reason: (m[6] || '').trim(),
      type: null, durationMs: null, message: null,
    };
    // YAML diagnostic block: "  ---" ... "  ..."
    if (lines[i + 1] && /^\s*---\s*$/.test(lines[i + 1])) {
      let j = i + 2;
      const yaml = [];
      while (j < lines.length && !/^\s*\.\.\.\s*$/.test(lines[j])) { yaml.push(lines[j]); j++; }
      i = j;
      for (let k = 0; k < yaml.length; k++) {
        const y = /^\s*(duration_ms|type|error|location):\s*(.*)$/.exec(yaml[k]);
        if (!y) continue;
        if (y[1] === 'duration_ms') entry.durationMs = Number(y[2]);
        else if (y[1] === 'type') entry.type = unquote(y[2]);
        else if (y[1] === 'location') entry.location = unquote(y[2]);
        else if (y[1] === 'error') {
          let msg = y[2].trim();
          if (msg === '|-' || msg === '|' || msg === '>-') {
            const base = (/^(\s*)/.exec(yaml[k + 1] || '') || ['', ''])[1].length;
            const parts = [];
            while (k + 1 < yaml.length && (/^\s*$/.test(yaml[k + 1]) || (/^(\s*)/.exec(yaml[k + 1])[1].length >= base && base > 0))) {
              parts.push(yaml[k + 1].slice(base)); k++;
            }
            msg = parts.join('\n').trim();
          } else msg = unquote(msg);
          entry.message = msg;
        }
      }
    }
    entries.push(entry);
  }

  // In node's TAP output a parent's result line comes after its children, indented less.
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const names = [e.name];
    let indent = e.indent;
    for (let j = i + 1; j < entries.length; j++) {
      if (entries[j].indent < indent) { names.unshift(entries[j].name); indent = entries[j].indent; }
    }
    e.fullName = names.join(' > ');
    e.hasChildren = i > 0 && entries[i - 1].indent > e.indent;
  }

  const tests = entries
    .filter((e) => e.type ? e.type === 'test' : !e.hasChildren)
    .map((e) => ({
      name: e.fullName,
      status: e.directive === 'SKIP' ? 'skipped' : e.directive === 'TODO' ? 'todo' : e.ok ? 'passed' : 'failed',
      durationMs: e.durationMs,
      message: e.ok ? null : e.message,
      location: e.location || null,
    }));
  // Suites that fail without failing children (e.g. a hook or import error) still count as failures.
  for (const e of entries) {
    if (e.type === 'suite' && !e.ok && !e.directive) {
      const prefix = e.fullName + ' > ';
      if (!tests.some((t) => t.name.startsWith(prefix) && t.status === 'failed')) {
        tests.push({ name: e.fullName, status: 'failed', durationMs: e.durationMs, message: e.message || 'suite failed', location: e.location || null });
      }
    }
  }
  return { parsed: sawPlanOrResult, tests };
}

module.exports = { parseTap };
