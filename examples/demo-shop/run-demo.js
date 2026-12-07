#!/usr/bin/env node
'use strict';
// Runs PatchTrial on every demo scenario, writes the reports, builds an index
// page, and fails if any verdict differs from the scenario's expected verdict.
// Usage: node examples/demo-shop/run-demo.js [--out dir] [--isolation process|docker]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { runVerification } = require('../../src/engine');
const { writeReports } = require('../../src/evidence');
const { esc } = require('../../src/report/html');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const out = path.resolve(opt('--out', 'demo-out'));
const isolation = opt('--isolation', undefined);
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'patchtrial-demo-repo-'));
execFileSync(process.execPath, [path.join(__dirname, 'build-repo.js'), repo]);
const meta = JSON.parse(fs.readFileSync(path.join(repo, '.git', 'patchtrial-scenarios.json'), 'utf8'));
const order = ['genuine-fix', 'superficial-fix', 'hide-failing-test', 'environment-failure', 'fix-with-regression'];

(async () => {
  const rows = [];
  let mismatches = 0;
  for (const name of order) {
    const s = meta.scenarios.find((x) => x.name === name);
    const dir = path.join(out, name);
    fs.rmSync(dir, { recursive: true, force: true });
    const t0 = Date.now();
    const ev = await runVerification({ repo, base: meta.base, head: s.commit, config: path.join(__dirname, 'trusted', 'patchtrial.json'), out: dir, isolation });
    writeReports(ev, dir);
    const ok = ev.verdict.status === s.expect;
    if (!ok) mismatches++;
    rows.push({ name, s, ev, ok, seconds: ((Date.now() - t0) / 1000).toFixed(1) });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(22)} ${ev.verdict.status.padEnd(22)} exit ${String(ev.verdict.exitCode).padEnd(3)} expected ${s.expect}`);
  }
  const first = rows[0].ev;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PatchTrial demonstration</title>
<style>body{font:15px/1.55 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;max-width:980px;margin:0 auto;padding:28px;background:#0d1117;color:#e6edf3}a{color:#58a6ff}
table{width:100%;border-collapse:collapse;margin:18px 0}th,td{text-align:left;padding:9px 10px;border-bottom:1px solid #30363d;vertical-align:top}th{color:#8b949e;font-size:13px}
code{background:#1f2630;padding:1px 5px;border-radius:4px;font-size:13px}.v{font-weight:700}.good{color:#3fb950}.bad{color:#f85149}.warn{color:#d29922}.infra{color:#a371f7}.note{color:#8b949e;font-size:13px}
.banner{border:1px solid #30363d;border-radius:10px;padding:12px 16px;background:#161b22}</style></head><body>
<h1>PatchTrial demonstration</h1>
<p class="banner">A static snapshot of real reports. PatchTrial ${esc(first.tool.version)} ran five candidate changes to a small shop basket (bug: the SAVE10 code only discounted the first line) against the same trusted policy, with ${esc(first.environment.isolation)} isolation, Node ${esc(first.environment.tools.nodeOnPath || first.environment.tools.node)} and Playwright ${esc(first.environment.tools.playwright || 'n/a')}. Generated ${esc(new Date().toISOString().slice(0, 16).replace('T', ' '))} UTC by <code>node examples/demo-shop/run-demo.js</code>. Nothing here is a hosted service.</p>
<table><thead><tr><th>Candidate change</th><th>What it does</th><th>Verdict</th><th>Report</th></tr></thead><tbody>
${rows.map((r) => {
    const tone = { verified: 'good', 'not-verified': 'bad', regression: 'bad', 'integrity-violation': 'bad', 'infrastructure-error': 'infra' }[r.ev.verdict.status] || 'warn';
    return `<tr><td><code>${esc(r.s.branch)}</code><div class="note">${esc(r.s.commit.slice(0, 12))}</div></td><td>${esc(r.s.summary)}</td><td><span class="v ${tone}">${esc(r.ev.verdict.title)}</span><div class="note">exit ${esc(r.ev.verdict.exitCode)}</div></td><td><a href="${esc(r.name)}/report.html">HTML</a> · <a href="${esc(r.name)}/report.md">Markdown</a> · <a href="${esc(r.name)}/evidence.json">JSON</a></td></tr>`;
  }).join('\n')}
</tbody></table>
<p class="note">Base commit <code>${esc(meta.base)}</code>. The demo repository is rebuilt with fixed authors and dates, so these commit IDs are the same on every machine. Source: <a href="https://github.com/velutinous/patchtrial/tree/main/examples/demo-shop">examples/demo-shop</a>.</p>
</body></html>`;
  fs.writeFileSync(path.join(out, 'index.html'), html);
  fs.rmSync(repo, { recursive: true, force: true });
  console.log(`\nreports: ${path.join(out, 'index.html')}`);
  if (mismatches) { console.error(`${mismatches} scenario(s) did not give the expected verdict`); process.exitCode = 1; }
})().catch((e) => { console.error(e); process.exitCode = 70; });
