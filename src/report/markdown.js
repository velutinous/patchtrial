'use strict';
// Markdown report, safe to post as a pull request comment. Every value that can
// come from the repository or a test run is escaped: no raw HTML, no links or
// images from candidate content, and @mentions are neutralised.

const ICON = {
  fixed: '✅', held: '✅', improved: '✅', 'not-reproduced': '⚠️', 'still-failing': '❌', regressed: '❌',
  'failing-on-both': '➖', 'infrastructure-error': '🛠️', inconclusive: '❔', cancelled: '⏹️',
};
const VERDICT_ICON = { verified: '✅', 'not-verified': '❌', regression: '❌', 'integrity-violation': '🚩', 'infrastructure-error': '🛠️', inconclusive: '❔', cancelled: '⏹️' };

function md(text) {
  return String(text === null || text === undefined ? '' : text)
    .replace(/\r?\n/g, ' ')
    .replace(/[\\`*_{}[\]<>#|~!]/g, '\\$&')
    .replace(/^([-+])/, '\\$1')
    .replace(/^(\d+)([.)])/, '$1\\$2')
    .replace(/@/g, '@\u200b')
    // Stop GitHub turning candidate-controlled URLs into live links.
    .replace(/:\/\//g, ':/\u200b/')
    .replace(/\bwww\./gi, 'www\u200b.');
}

function code(text) {
  // Inline code cannot contain backticks safely: replace them.
  return '`' + String(text).replace(/`/g, 'ˋ').replace(/\r?\n/g, ' ').slice(0, 300) + '`';
}

function fence(text, max = 3000) {
  let s = String(text || '').slice(0, max);
  s = s.replace(/`{3,}/g, (m) => m.replace(/`/g, 'ˋ'));
  return '```text\n' + s + (String(text || '').length > max ? '\n…' : '') + '\n```';
}

function short(sha) { return sha ? sha.slice(0, 12) : '?'; }

function renderMarkdown(ev, { maxTests = 30 } = {}) {
  const v = ev.verdict;
  const out = [];
  out.push(`## ${VERDICT_ICON[v.status] || ''} PatchTrial: ${md(v.title)}`);
  out.push('');
  out.push(md(v.summary));
  out.push('');
  out.push(`Base ${code(short(ev.subject.base.commit))} → head ${code(short(ev.subject.head.commit))} · ${ev.checks.length} check(s) · exit code ${v.exitCode} · PatchTrial ${md(ev.tool.version)}`);
  out.push('');
  if (v.reasons.length) {
    out.push('**Why**');
    out.push('');
    for (const r of v.reasons) out.push(`- ${md(r)}`);
    out.push('');
  }
  out.push('| Check | Intent | Provenance | Base | Head | Outcome |');
  out.push('|---|---|---|---|---|---|');
  for (const c of ev.checks) {
    const prov = c.provenance.independent ? `${md(c.provenance.source)} (independent)` : `${md(c.provenance.source)} (**candidate\\-supplied**)`;
    out.push(`| ${code(c.id)} | ${md(c.intent)} | ${prov} | ${md(c.base.status)} | ${md(c.head.status)} | ${ICON[c.outcome] || ''} ${md(c.outcomeLabel)} |`);
  }
  out.push('');

  const changed = [];
  for (const c of ev.checks) for (const t of c.tests) if (t.change !== 'same') changed.push({ check: c.id, ...t });
  if (changed.length) {
    out.push('<details><summary>Test-level changes between base and head</summary>');
    out.push('');
    out.push('| Check | Test | Base | Head |');
    out.push('|---|---|---|---|');
    for (const t of changed.slice(0, maxTests)) out.push(`| ${code(t.check)} | ${md(t.name)} | ${md(t.base)} | ${md(t.head)} |`);
    if (changed.length > maxTests) out.push(`| … | ${changed.length - maxTests} more in the full report | | |`);
    out.push('');
    out.push('</details>');
    out.push('');
  }

  const flags = ev.integrity.flags.filter((f) => f.severity !== 'info');
  if (flags.length) {
    out.push(`### 🚩 Verification integrity (${flags.length} flag${flags.length === 1 ? '' : 's'})`);
    out.push('');
    for (const f of flags) {
      out.push(`- **${md(f.severity)}** ${code(f.rule)} ${md(f.message)}${f.file ? ` in ${code(f.file + (f.line ? ':' + f.line : ''))}` : ''}${f.evidence ? ` → ${code(f.evidence)}` : ''}`);
    }
    out.push('');
    out.push('_Integrity flags come from pattern-based reading of the diff. They are reasons to look, not proof of intent._');
    out.push('');
  }

  const browser = [];
  for (const c of ev.checks) {
    for (const side of ['base', 'head']) {
      const b = c[side].runs[0] && c[side].runs[0].browser;
      if (!b) continue;
      browser.push(`- ${code(c.id)} on ${side}: ${b.steps.filter((s) => s.status === 'passed').length}/${b.steps.length} steps passed, ${b.consoleErrors.length} console error(s), ${b.pageErrors.length} page error(s), ${b.networkFailures.length} failed request(s), ${c[side].runs[0].artifacts.length} artifact(s)`);
    }
  }
  if (browser.length) {
    out.push('### Browser evidence');
    out.push('');
    out.push(...browser);
    out.push('');
    out.push('_Screenshots and traces are in the evidence bundle. They illustrate the run; only explicit assertions decide a browser check._');
    out.push('');
  }

  const infra = ev.checks.filter((c) => c.outcome === 'infrastructure-error' || c.outcome === 'inconclusive');
  for (const c of infra) {
    out.push(`<details><summary>${md(c.id)}: ${md(c.outcomeLabel)}</summary>`);
    out.push('');
    out.push(md(c.explanation));
    out.push('');
    out.push('</details>');
    out.push('');
  }
  if (ev.setup && (ev.setup.base.status === 'failed' || ev.setup.head.status === 'failed')) {
    for (const side of ['base', 'head']) {
      if (ev.setup[side].status !== 'failed') continue;
      out.push(`<details><summary>Setup failed on ${side}</summary>`);
      out.push('');
      out.push(fence((ev.setup[side].stderr || ev.setup[side].stdout || '').split('\n').slice(-30).join('\n')));
      out.push('</details>');
      out.push('');
    }
  }

  out.push('### What this does not show');
  out.push('');
  for (const l of ev.limitations) out.push(`- ${md(l)}`);
  out.push('');
  out.push(`<sub>Config ${code(short(ev.policy.configHash))} from ${md(ev.policy.source.kind)} · environment ${code(short(ev.environment.environmentHash))} · ${md(ev.environment.isolation)} isolation · Node ${md(ev.environment.tools.nodeOnPath || ev.environment.tools.node)} · run ${md(ev.runId)}</sub>`);
  return out.join('\n') + '\n';
}

module.exports = { renderMarkdown, md };
