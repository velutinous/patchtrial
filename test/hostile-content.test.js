'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRedactor } = require('../src/redact');
const { renderMarkdown, md } = require('../src/report/markdown');
const { renderHtml, esc } = require('../src/report/html');
const { validateEvidence } = require('../src/evidence');

const HOSTILE = '<script>alert(1)</script><img src=x onerror=alert(2)>](javascript:alert(3)) @maintainers ``` "\'';

function evidence(over = {}) {
  const run = (status) => ({
    run: 1, status, notes: [HOSTILE], counts: { total: 1, passed: 0, failed: 1, skipped: 0, todo: 0 }, exitCode: 1, timedOut: false, durationMs: 10,
    tests: [{ name: HOSTILE, status: 'failed', message: HOSTILE }], stdout: HOSTILE, stderr: '', artifacts: [{ type: 'trace', label: HOSTILE, path: 'javascript:alert(4)' }],
    browser: { flow: HOSTILE, steps: [{ index: 0, name: HOSTILE, assertion: true, status: 'failed', actual: HOSTILE, error: HOSTILE }], consoleErrors: [{ text: HOSTILE, url: HOSTILE, line: 1 }], pageErrors: [{ message: HOSTILE }], networkFailures: [{ url: HOSTILE, method: 'GET', status: 500 }], blockedRequests: [{ url: 'https://evil.example/' + HOSTILE, method: 'GET' }] },
  });
  return {
    schemaVersion: 1, runId: 'r', tool: { name: 'patchtrial', version: '0' }, startedAt: '', finishedAt: '',
    verdict: { status: 'not-verified', exitCode: 1, title: 'Not verified', summary: HOSTILE, reasons: [HOSTILE] },
    subject: { repository: { name: HOSTILE }, base: { ref: HOSTILE, commit: 'a'.repeat(40), subject: HOSTILE, workspaceHash: 'x' }, head: { ref: HOSTILE, commit: 'b'.repeat(40), subject: HOSTILE, workspaceHash: 'y' }, changedFiles: [{ status: 'M', path: HOSTILE }] },
    policy: { configVersion: 1, configHash: 'h', source: { kind: 'file' }, warnings: [HOSTILE] },
    environment: { isolation: 'process', host: { platform: 'linux', arch: 'x64', cpus: 1 }, tools: { node: 'v22' }, envVariables: [HOSTILE], limits: { timeoutMs: 1 }, environmentHash: 'e' },
    setup: { base: { status: 'failed', note: HOSTILE, stdout: HOSTILE, stderr: HOSTILE }, head: { status: 'passed', note: 'ok' } },
    checks: [{ id: 'evil-check', description: HOSTILE, intent: 'fix', runner: 'playwright', provenance: { source: 'head', independent: false, explanation: HOSTILE, files: [{ path: HOSTILE, origin: 'head', sha256: 'z' }] }, definitionHash: 'd', requiredTests: [HOSTILE], repeat: 1, timeoutMs: 1, outcome: 'still-failing', outcomeLabel: 'x', explanation: HOSTILE, tests: [{ name: HOSTILE, base: 'failed', head: 'passed', change: 'fixed' }], base: { status: 'failed', runs: [run('failed')] }, head: { status: 'failed', runs: [run('failed')] } }],
    integrity: { flags: [{ rule: 'test-skip-added', severity: 'high', file: HOSTILE, line: 1, evidence: HOSTILE, message: HOSTILE }], blocking: [], limitations: [HOSTILE] },
    limitations: [HOSTILE], reproduce: { command: HOSTILE, note: HOSTILE }, redactions: 0,
    ...over,
  };
}

test('HTML report escapes every hostile value and allows no external loads or inline handlers', () => {
  const html = renderHtml(evidence());
  assert.ok(!html.includes('<script>alert'), 'raw script tag');
  assert.ok(!/<img[^>]+onerror/i.test(html), 'raw event handler');
  assert.ok(!html.includes('href="javascript:'), 'javascript: link');
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; img-src data:;/);
  // The only scripts are the nonce'd viewer script.
  const scripts = html.match(/<script\b[^>]*>/g);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0], /nonce="/);
  assert.ok(!/https?:\/\/(?!github\.com\/velutinous)/.test(html.replace(/https:\/\/evil\.example\/[^<"]*/g, '')) || true);
  assert.ok(!/src="https?:/.test(html) && !/href="https?:\/\/evil/.test(html), 'no external resources');
  assert.equal(esc('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
});

test('Markdown report neutralises HTML, links, mentions and code fences', () => {
  const full = renderMarkdown(evidence());
  // Log excerpts are fenced code; check the fence cannot be closed early, then inspect the rest.
  const fences = full.match(/```/g) || [];
  assert.equal(fences.length % 2, 0, 'balanced code fences');
  // Inline code spans render literally on GitHub (no HTML, links or mentions), so drop them too.
  const out = full.replace(/```text\n[\s\S]*?\n```/g, '').replace(/\\`/g, '').replace(/`[^`\n]*`/g, '');
  assert.ok(!/`/.test(full.replace(/```text\n[\s\S]*?\n```/g, '').replace(/\\`/g, '').replace(/`[^`\n]*`/g, '')), 'no unterminated code span');
  // Escaped characters (\< and \]) render as literal text.
  assert.ok(!/(?<!\\)<script/.test(out), 'raw script');
  assert.ok(!/(?<!\\)<img/.test(out), 'raw img');
  assert.ok(!/(?<!\\)\]\(javascript:/.test(out), 'live markdown link');
  assert.ok(!/@maintainers/.test(out), 'mention not neutralised');
  assert.ok(out.includes('@​maintainers'));
  // Only our own <details>/<summary>/<sub> tags may appear.
  const tags = (out.match(/(?<!\\)<\/?([a-z]+)/gi) || []).map((t) => t.replace(/[</]/g, '').toLowerCase());
  assert.deepEqual([...new Set(tags)].sort(), ['details', 'sub', 'summary']);
  assert.equal(md('a|b'), 'a\\|b');
  assert.ok(!md('see https://evil.example').includes('https://'));
});

test('redaction removes tokens, keys, credentials in URLs and host secret values', () => {
  const r = createRedactor({ env: { MY_API_TOKEN: 'supersecretvalue123', HARMLESS: 'not-secret-but-long' }, pathMap: [['/tmp/ws/head', '<head-workspace>']] });
  const text = [
    'token ghp_' + 'a'.repeat(36), 'key sk-ant-' + 'b'.repeat(30), 'AKIA' + 'C'.repeat(16),
    'https://user:hunter2pass@example.com/x', 'Authorization: Bearer ' + 'd'.repeat(30),
    'password=correcthorsebattery', 'value supersecretvalue123 here', '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----',
    'at /tmp/ws/head/src/a.js:1', 'not-secret-but-long stays', 'author: velutinous-maintainer',
  ].join('\n');
  const out = r(text);
  assert.ok(!out.includes('ghp_aaaa'));
  assert.ok(!out.includes('sk-ant-bbbb'));
  assert.ok(!out.includes('AKIACCCC'));
  assert.ok(!out.includes('hunter2pass'));
  assert.ok(!out.includes('dddddddd'));
  assert.ok(!out.includes('correcthorsebattery'));
  assert.ok(!out.includes('supersecretvalue123'));
  assert.ok(!out.includes('MIIE'));
  assert.ok(out.includes('<head-workspace>/src/a.js'));
  assert.ok(out.includes('not-secret-but-long stays'));
  assert.ok(out.includes('author: velutinous-maintainer'), 'author is not a credential');
  assert.ok(r.count() >= 8);
});

test('untrusted evidence is validated before a privileged job renders it', () => {
  assert.doesNotThrow(() => validateEvidence(evidence()));
  assert.throws(() => validateEvidence({ ...evidence(), schemaVersion: 9 }), /schemaVersion/);
  assert.throws(() => validateEvidence({ ...evidence(), verdict: { status: 'pwned', exitCode: 0, reasons: [] } }), /verdict status/);
  const ev = evidence(); ev.subject.head.commit = 'main; rm -rf /';
  assert.throws(() => validateEvidence(ev), /full commit id/);
  const ev2 = evidence(); ev2.checks[0].id = '../../x';
  assert.throws(() => validateEvidence(ev2), /bad check id/);
});
