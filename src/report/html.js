'use strict';
// Standalone HTML evidence viewer: one file, no external requests, a strict
// Content-Security-Policy, and every value escaped. Screenshots are embedded as
// data: URIs (up to a size budget) so the file can be archived or attached alone.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_EMBED_BYTES = 12 * 1024 * 1024;

function esc(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const TONE = {
  fixed: 'good', held: 'good', improved: 'good', verified: 'good', passed: 'good',
  'not-reproduced': 'warn', inconclusive: 'warn', flaky: 'warn', skipped: 'warn', 'no-tests': 'warn', 'missing-tests': 'warn', timeout: 'warn', 'failing-on-both': 'muted',
  'still-failing': 'bad', regressed: 'bad', 'not-verified': 'bad', regression: 'bad', failed: 'bad', 'integrity-violation': 'bad', broke: 'bad', disappeared: 'warn',
  'infrastructure-error': 'infra', infra: 'infra', cancelled: 'muted', absent: 'muted', same: 'muted', new: 'info', changed: 'warn', todo: 'warn',
};
const pill = (s, label) => `<span class="pill ${TONE[s] || 'muted'}">${esc(label || s)}</span>`;
const short = (s) => (s ? s.slice(0, 12) : '');
// Artifact links must be plain relative paths inside the evidence folder.
const safeHref = (p) => (typeof p === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(p) && !p.split('/').includes('..') ? p : null);
const artifactLink = (p, label) => { const h = safeHref(p); return h ? `<a href="${esc(h)}">${esc(label)}</a>` : `<span>${esc(label)} <span class="dim">(unsafe path not linked)</span></span>`; };

function embedder(outDir) {
  let used = 0;
  return (rel) => {
    if (!safeHref(rel)) return null;
    const p = path.join(outDir, rel);
    try {
      const st = fs.statSync(p);
      if (/\.png$/i.test(p) && used + st.size <= MAX_EMBED_BYTES) {
        used += st.size;
        return 'data:image/png;base64,' + fs.readFileSync(p).toString('base64');
      }
    } catch { /* missing */ }
    return null;
  };
}

function logBlock(title, text) {
  if (!text || !text.trim()) return '';
  const lines = text.split('\n').length;
  return `<details class="log"><summary>${esc(title)} <span class="dim">${lines} line${lines === 1 ? '' : 's'}</span></summary><pre>${esc(text)}</pre></details>`;
}

function renderRun(run, side, embed) {
  if (!run) return '<p class="dim">Did not run.</p>';
  const parts = [];
  parts.push(`<div class="runhead">${pill(run.status)} <span class="dim">${run.durationMs !== null ? (run.durationMs / 1000).toFixed(2) + ' s' : ''}${run.exitCode !== null && run.exitCode !== undefined ? ' · exit ' + esc(run.exitCode) : ''}${run.counts ? ` · ${run.counts.passed} passed, ${run.counts.failed} failed, ${run.counts.skipped + (run.counts.todo || 0)} skipped` : ''}</span></div>`);
  if (run.notes && run.notes.length) parts.push(`<ul class="notes">${run.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`);
  const b = run.browser;
  if (b) {
    parts.push(`<ol class="steps">${b.steps.map((s) => `<li class="${s.status}"><span class="sname">${esc(s.name)}</span>${s.actual !== null && s.assertion ? ` <span class="dim">actual: <code>${esc(s.actual)}</code></span>` : ''}${s.error ? `<div class="err">${esc(s.error)}</div>` : ''}</li>`).join('')}</ol>`);
    const shots = run.artifacts.filter((a) => a.type === 'screenshot');
    if (shots.length) {
      parts.push(`<div class="shots">${shots.map((a) => {
        const src = embed(a.path);
        const img = src ? `<img src="${src}" alt="${esc(side + ': ' + a.label)}" loading="lazy">` : artifactLink(a.path, a.path);
        return `<figure${a.failure ? ' class="failure"' : ''}>${img}<figcaption>${esc(a.label)}</figcaption></figure>`;
      }).join('')}</div><p class="caveat">Screenshots illustrate the run. They are not proof of correctness; the assertions above decide the check.</p>`);
    }
    const issues = [
      ...b.consoleErrors.map((c) => `<li><b>console</b> ${esc(c.text)}${c.url ? ` <span class="dim">${esc(c.url)}:${esc(c.line)}</span>` : ''}</li>`),
      ...b.pageErrors.map((p) => `<li><b>uncaught</b> ${esc(p.message)}</li>`),
      ...b.networkFailures.map((n) => `<li><b>network</b> ${esc(n.method)} ${esc(n.url)} → ${esc(n.status || n.error)}</li>`),
      ...b.blockedRequests.map((n) => `<li><b>blocked</b> ${esc(n.method)} ${esc(n.url)} <span class="dim">(other origin, kept local)</span></li>`),
    ];
    if (issues.length) parts.push(`<ul class="issues">${issues.join('')}</ul>`);
    const others = run.artifacts.filter((a) => a.type !== 'screenshot');
    if (others.length) parts.push(`<p class="artifacts">${others.map((a) => artifactLink(a.path, a.label)).join(' · ')}</p>`);
  }
  parts.push(logBlock('stdout', run.stdout));
  parts.push(logBlock('stderr', run.stderr));
  return parts.join('');
}

function renderHtml(ev, { outDir = '.' } = {}) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const embed = embedder(outDir);
  const v = ev.verdict;
  const tonev = TONE[v.status] || 'muted';

  const matrix = ev.checks.map((c) => `<tr>
    <td><a href="#check-${esc(c.id)}"><code>${esc(c.id)}</code></a>${c.description ? `<div class="dim small">${esc(c.description)}</div>` : ''}</td>
    <td>${esc(c.intent)}</td><td>${esc(c.runner)}</td>
    <td>${c.provenance.independent ? `<span class="pill good">${esc(c.provenance.source)} · independent</span>` : `<span class="pill warn">${esc(c.provenance.source)} · candidate-supplied</span>`}</td>
    <td>${pill(c.base.status)}</td><td class="arrow">→</td><td>${pill(c.head.status)}</td>
    <td>${pill(c.outcome, c.outcomeLabel)}</td></tr>`).join('');

  const checkSections = ev.checks.map((c) => {
    const changedCount = c.tests.filter((t) => t.change !== 'same').length;
    const rows = c.tests.map((t) => `<tr class="${t.change === 'same' ? 'same' : 'diff'}"><td>${esc(t.name)}</td><td>${pill(t.base)}</td><td>${pill(t.head)}</td><td>${t.change === 'same' ? '' : pill(t.change)}</td></tr>`).join('');
    const files = c.provenance.files.map((f) => `<li><code>${esc(f.path)}</code> <span class="dim">${esc(f.origin)} · sha256 ${esc(short(f.sha256))}${f.otherRevision ? ' · other revision: ' + esc(f.otherRevision) : ''}</span></li>`).join('');
    const repeats = (side) => c[side].runs.length > 1 ? `<p class="dim">${c[side].runs.length} runs: ${c[side].runs.map((r) => esc(r.status)).join(', ')}</p>` : '';
    return `<section class="check" id="check-${esc(c.id)}">
      <h3><code>${esc(c.id)}</code> ${pill(c.outcome, c.outcomeLabel)}</h3>
      ${c.description ? `<p>${esc(c.description)}</p>` : ''}
      <p class="explain">${esc(c.explanation)}</p>
      <div class="prov ${c.provenance.independent ? 'ok' : 'cand'}"><b>Provenance:</b> ${esc(c.provenance.explanation)}<ul>${files}</ul>
      <div class="dim small">definition ${esc(short(c.definitionHash))} · intent ${esc(c.intent)} · timeout ${esc(c.timeoutMs)} ms · repeat ${esc(c.repeat)}${c.requiredTests.length ? ' · required tests: ' + c.requiredTests.map(esc).join(', ') : ''}</div></div>
      ${c.tests.length ? `<details class="tests" open><summary>Tests: ${c.tests.length} total, ${changedCount} changed between revisions</summary>
      <label class="toggle"><input type="checkbox" class="only-changed"> show only changed</label>
      <table class="tt"><thead><tr><th>Test</th><th>Base</th><th>Head</th><th>Change</th></tr></thead><tbody>${rows}</tbody></table></details>` : ''}
      <div class="sides"><div class="side"><h4>Base <code>${esc(short(ev.subject.base.commit))}</code></h4>${repeats('base')}${renderRun(c.base.runs[0], 'base', embed)}</div>
      <div class="side"><h4>Head <code>${esc(short(ev.subject.head.commit))}</code></h4>${repeats('head')}${renderRun(c.head.runs[0], 'head', embed)}</div></div>
    </section>`;
  }).join('');

  const flags = ev.integrity.flags;
  const flagRows = flags.map((f) => `<tr class="sev-${esc(f.severity)}"><td><span class="pill ${f.severity === 'high' ? 'bad' : f.severity === 'medium' ? 'warn' : 'muted'}">${esc(f.severity)}</span></td><td><code>${esc(f.rule)}</code>${ev.integrity.blocking.includes(f.rule) && f.severity !== 'info' ? ' <span class="pill bad">blocking</span>' : ''}</td><td>${esc(f.message)}${f.evidence ? `<div><code>${esc(f.evidence)}</code></div>` : ''}</td><td>${f.file ? `<code>${esc(f.file)}${f.line ? ':' + esc(f.line) : ''}</code>` : ''}</td></tr>`).join('');

  const setupRows = ['base', 'head'].map((s) => `<tr><td>${s}</td><td>${pill(ev.setup[s].status)}</td><td>${esc(ev.setup[s].note)}</td></tr>`).join('');
  const setupLogs = ['base', 'head'].filter((s) => ev.setup[s].status === 'failed').map((s) => logBlock(`setup output (${s})`, (ev.setup[s].stdout || '') + (ev.setup[s].stderr || ''))).join('');
  const env = ev.environment;
  const t = env.tools;
  const changed = ev.subject.changedFiles.map((f) => `<li><span class="st st-${esc(f.status)}">${esc(f.status)}</span> <code>${esc(f.from ? f.from + ' → ' + f.path : f.path)}</code></li>`).join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>PatchTrial: ${esc(v.title)} · ${esc(ev.subject.repository.name)} ${esc(short(ev.subject.head.commit))}</title>
<style nonce="${nonce}">
:root{--bg:#0d1117;--panel:#161b22;--line:#30363d;--text:#e6edf3;--dim:#8b949e;--good:#3fb950;--bad:#f85149;--warn:#d29922;--infra:#a371f7;--info:#58a6ff;--code:#1f2630}
@media (prefers-color-scheme: light){:root{--bg:#f6f8fa;--panel:#fff;--line:#d0d7de;--text:#1f2328;--dim:#59636e;--good:#1a7f37;--bad:#cf222e;--warn:#9a6700;--infra:#8250df;--info:#0969da;--code:#eff2f5}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}
main{max-width:1180px;margin:0 auto;padding:24px}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px}
code{background:var(--code);padding:1px 5px;border-radius:4px}
pre{background:var(--code);padding:12px;border-radius:6px;overflow:auto;max-height:420px;white-space:pre-wrap;word-break:break-word}
a{color:var(--info)}
.brand{display:flex;justify-content:space-between;align-items:center;color:var(--dim);font-size:13px;margin-bottom:14px}
.brand b{color:var(--text);letter-spacing:.3px}
.verdict{border:1px solid var(--line);border-left:6px solid var(--${tonev === 'muted' ? 'dim' : tonev});background:var(--panel);border-radius:10px;padding:18px 22px;margin-bottom:18px}
.verdict h1{margin:0 0 6px;font-size:26px}.verdict .code{color:var(--dim);font-size:13px}
.verdict ul{margin:10px 0 0;padding-left:20px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-bottom:18px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.card h2{font-size:12px;text-transform:uppercase;letter-spacing:.6px;color:var(--dim);margin:0 0 8px}
.kv{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;font-size:13px}.kv span:nth-child(odd){color:var(--dim)}
h2.sec{font-size:18px;margin:28px 0 10px;padding-bottom:6px;border-bottom:1px solid var(--line)}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:12px;color:var(--dim);font-weight:600}
tr:last-child td{border-bottom:0}td.arrow{color:var(--dim);padding:8px 0}
.pill{display:inline-block;padding:1px 9px;border-radius:999px;font-size:12px;font-weight:600;border:1px solid currentColor;white-space:nowrap}
.pill.good{color:var(--good)}.pill.bad{color:var(--bad)}.pill.warn{color:var(--warn)}.pill.infra{color:var(--infra)}.pill.info{color:var(--info)}.pill.muted{color:var(--dim)}
.check{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin:14px 0}
.check h3{margin:0 0 6px;font-size:16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.explain{margin:4px 0 10px}
.prov{border-radius:8px;padding:10px 12px;margin:8px 0 12px;font-size:13px;border:1px dashed var(--line)}.prov.cand{border-color:var(--warn)}.prov ul{margin:6px 0;padding-left:18px}
.sides{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media (max-width:820px){.sides{grid-template-columns:1fr}}
.side{border:1px solid var(--line);border-radius:8px;padding:10px 12px;min-width:0}.side h4{margin:0 0 8px}
.runhead{margin-bottom:6px}.notes{margin:4px 0 8px;padding-left:18px;color:var(--dim);font-size:13px}
.steps{padding-left:22px;margin:6px 0}.steps li{margin:3px 0}.steps li.failed .sname{color:var(--bad);font-weight:600}.steps li.passed::marker{color:var(--good)}
.err{color:var(--bad);font-family:ui-monospace,monospace;font-size:12px;white-space:pre-wrap}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;margin:8px 0}
figure{margin:0;border:1px solid var(--line);border-radius:6px;overflow:hidden;background:var(--bg)}figure.failure{border-color:var(--bad)}
figure img{display:block;width:100%;height:auto;cursor:zoom-in}figcaption{font-size:12px;padding:4px 8px;color:var(--dim)}
.caveat{font-size:12px;color:var(--dim);font-style:italic}
.issues{font-size:13px;padding-left:18px}.issues b{color:var(--warn);font-weight:600}
.dim{color:var(--dim)}.small{font-size:12px}
details.log summary,details.tests summary{cursor:pointer;color:var(--dim);margin:6px 0}
.toggle{font-size:12px;color:var(--dim);display:block;margin:4px 0}
.tt tr.same td{color:var(--dim)}body.only-changed .tt tr.same{display:none}
.st{display:inline-block;width:18px;font-weight:700;color:var(--dim)}.st-D{color:var(--bad)}.st-A{color:var(--good)}.st-M{color:var(--warn)}.st-R{color:var(--info)}
ul.files{columns:2;font-size:13px;padding-left:18px}@media (max-width:820px){ul.files{columns:1}}
.lb{position:fixed;inset:0;background:rgba(0,0,0,.85);display:none;align-items:center;justify-content:center;padding:24px;cursor:zoom-out}.lb.on{display:flex}.lb img{max-width:100%;max-height:100%}
footer{color:var(--dim);font-size:12px;margin:30px 0 10px;border-top:1px solid var(--line);padding-top:12px}
</style></head>
<body><main>
<div class="brand"><span><b>PatchTrial</b> evidence report</span><span>${esc(ev.tool.version)} · ${esc(ev.finishedAt)}</span></div>
<section class="verdict"><h1>${esc(v.title)}</h1><div>${esc(v.summary)}</div>
<div class="code">exit code ${esc(v.exitCode)} · ${esc(ev.checks.length)} check(s) · ${esc(flags.filter((f) => f.severity !== 'info').length)} integrity flag(s)</div>
${v.reasons.length ? `<ul>${v.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}</section>

<div class="grid">
<div class="card"><h2>Base revision</h2><div class="kv"><span>commit</span><code>${esc(ev.subject.base.commit)}</code><span>ref</span><span>${esc(ev.subject.base.ref)}</span><span>subject</span><span>${esc(ev.subject.base.subject)}</span><span>tree</span><code>${esc(short(ev.subject.base.workspaceHash))}</code></div></div>
<div class="card"><h2>Head revision</h2><div class="kv"><span>commit</span><code>${esc(ev.subject.head.commit)}</code><span>ref</span><span>${esc(ev.subject.head.ref)}</span><span>subject</span><span>${esc(ev.subject.head.subject)}</span><span>tree</span><code>${esc(short(ev.subject.head.workspaceHash))}</code></div></div>
<div class="card"><h2>Policy and environment</h2><div class="kv"><span>config</span><span>v${esc(ev.policy.configVersion)} · ${esc(ev.policy.source.kind)} · <code>${esc(short(ev.policy.configHash))}</code></span><span>isolation</span><span>${esc(env.isolation)}${env.docker ? ' · ' + esc(env.docker.image) : ''}</span><span>tools</span><span>node ${esc(t.nodeOnPath || t.node)} · npm ${esc(t.npm)} · git ${esc(t.git)}${t.playwright ? ' · playwright ' + esc(t.playwright) : ''}</span><span>env hash</span><code>${esc(short(env.environmentHash))}</code></div></div>
</div>
${ev.policy.warnings.map((w) => `<p class="card" style="border-color:var(--warn)">⚠️ ${esc(w)}</p>`).join('')}

<h2 class="sec">Checks</h2>
<table><thead><tr><th>Check</th><th>Intent</th><th>Runner</th><th>Provenance</th><th>Base</th><th></th><th>Head</th><th>Outcome</th></tr></thead><tbody>${matrix}</tbody></table>
${checkSections}

<h2 class="sec">Verification integrity</h2>
${flags.length ? `<table><thead><tr><th>Severity</th><th>Rule</th><th>Finding</th><th>Where</th></tr></thead><tbody>${flagRows}</tbody></table>` : '<p>No changes to tests, skips, scripts, CI or policy were detected.</p>'}
<details class="log"><summary>How this detection works and what it can miss</summary><ul>${ev.integrity.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>

<h2 class="sec">Setup</h2>
<table><thead><tr><th>Revision</th><th>Status</th><th>Note</th></tr></thead><tbody>${setupRows}</tbody></table>${setupLogs}

<h2 class="sec">Changed files (${ev.subject.changedFiles.length})</h2>
<ul class="files">${changed}</ul>

<h2 class="sec">Limits of this evidence</h2>
<ul>${ev.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>

<h2 class="sec">Reproduce</h2>
<pre>${esc(ev.reproduce.command)}</pre><p class="dim">${esc(ev.reproduce.note)}</p>
<div class="kv small"><span>environment variables</span><span>${env.envVariables.map((n) => `<code>${esc(n)}</code>`).join(' ')}</span><span>limits</span><span>${Object.entries(env.limits).map(([k, x]) => `${esc(k)}=${esc(x)}`).join(' · ')}</span><span>host</span><span>${esc(env.host.platform)} ${esc(env.host.arch)} · ${esc(env.host.cpus)} CPUs</span></div>

<footer>Generated by PatchTrial ${esc(ev.tool.version)} · run ${esc(ev.runId)} · ${esc(ev.redactions)} value(s) redacted. This report makes no network requests.</footer>
</main>
<div class="lb" id="lb"><img alt="enlarged screenshot" id="lbimg"></div>
<script nonce="${nonce}">
document.querySelectorAll('.only-changed').forEach(function(cb){cb.addEventListener('change',function(){document.body.classList.toggle('only-changed',cb.checked);document.querySelectorAll('.only-changed').forEach(function(o){o.checked=cb.checked;});});});
var lb=document.getElementById('lb'),li=document.getElementById('lbimg');
document.querySelectorAll('figure img').forEach(function(i){i.addEventListener('click',function(){li.src=i.src;lb.classList.add('on');});});
lb.addEventListener('click',function(){lb.classList.remove('on');li.removeAttribute('src');});
</script>
</body></html>
`;
}

module.exports = { renderHtml, esc };
