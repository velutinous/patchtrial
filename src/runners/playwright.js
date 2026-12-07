'use strict';
// Browser evidence runner. Starts the candidate's web server inside the sandbox,
// then drives Chromium through a declarative flow (JSON, from the trusted policy)
// with Playwright. Records per-step assertions, screenshots, console errors,
// uncaught page errors, network failures, blocked third-party requests, and an
// optional trace and video. Screenshots are illustrations: the verdict comes from
// the explicit assertions, never from an image.

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { countTests } = require('./common');
const { freePort } = require('../sandbox');

const STEP_KINDS = ['goto', 'click', 'fill', 'press', 'select', 'check', 'expectText', 'expectVisible', 'expectHidden', 'expectUrl', 'expectCount', 'screenshot', 'wait'];

class FlowError extends Error {}

function validateFlow(flow) {
  if (!flow || typeof flow !== 'object') throw new FlowError('flow must be a JSON object');
  if (flow.version !== 1) throw new FlowError('flow "version" must be 1');
  if (!Array.isArray(flow.steps) || !flow.steps.length) throw new FlowError('flow needs a non-empty "steps" array');
  flow.steps.forEach((s, i) => {
    const kinds = Object.keys(s).filter((k) => STEP_KINDS.includes(k));
    if (kinds.length !== 1) throw new FlowError(`steps[${i}] must have exactly one action (${STEP_KINDS.join(', ')})`);
    if (s.goto !== undefined && (typeof s.goto !== 'string' || !s.goto.startsWith('/'))) {
      throw new FlowError(`steps[${i}].goto must be a path starting with "/" (flows only visit the app under test)`);
    }
    if (s.wait !== undefined && !(Number.isFinite(s.wait) && s.wait >= 0 && s.wait <= 10000)) throw new FlowError(`steps[${i}].wait must be 0-10000 ms`);
  });
  return {
    name: typeof flow.name === 'string' ? flow.name : 'browser flow',
    steps: flow.steps,
    assertTimeoutMs: flow.assertTimeoutMs || 5000,
    failOn: { consoleErrors: true, pageErrors: true, networkFailures: true, ...(flow.failOn || {}) },
    ignoreConsole: (flow.ignoreConsole || []).map((r) => new RegExp(r)),
    ignoreNetwork: (flow.ignoreNetwork || []).map((r) => new RegExp(r)),
  };
}

function describeStep(s) {
  if (s.name) return s.name;
  const k = Object.keys(s).find((x) => STEP_KINDS.includes(x));
  const v = s[k];
  if (k === 'expectText') return `text of ${v.selector} ${v.equals !== undefined ? 'equals ' + JSON.stringify(v.equals) : v.contains !== undefined ? 'contains ' + JSON.stringify(v.contains) : 'matches /' + v.matches + '/'}`;
  if (k === 'expectCount') return `${v.selector} count equals ${v.equals}`;
  if (k === 'expectUrl') return `URL ${v.equals !== undefined ? 'equals ' + v.equals : 'contains ' + v.contains}`;
  if (k === 'fill') return `fill ${v.selector} with ${JSON.stringify(v.value)}`;
  if (k === 'press') return `press ${v.key} in ${v.selector}`;
  if (k === 'select') return `select ${JSON.stringify(v.value)} in ${v.selector}`;
  return `${k} ${typeof v === 'string' || typeof v === 'number' ? v : JSON.stringify(v)}`;
}

/** Load Playwright only from PatchTrial's own installation, never from the candidate workspace. */
function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    try { return require('playwright-core'); } catch { return null; }
  }
}

function waitForServer(url, { timeoutMs, service }) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    let exited = false;
    service.done.then(() => { exited = true; });
    const attempt = () => {
      if (exited) return resolve({ ready: false, reason: 'the server process exited before it accepted connections' });
      if (Date.now() > deadline) return resolve({ ready: false, reason: `the server did not respond at ${url} within ${timeoutMs} ms` });
      const req = http.get(url, { timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode < 500) resolve({ ready: true });
        else setTimeout(attempt, 250);
      });
      req.on('error', () => setTimeout(attempt, 250));
      req.on('timeout', () => { req.destroy(); });
    };
    attempt();
  });
}

async function poll(fn, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last;
  for (;;) {
    try { last = await fn(); } catch (e) { last = { ok: false, actual: null, error: e.message.split('\n')[0] }; }
    if (last.ok || Date.now() > deadline) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function runStep(page, step, flow, base) {
  const t = flow.assertTimeoutMs;
  if (step.goto !== undefined) { const r = await page.goto(base + step.goto, { waitUntil: 'load', timeout: 15000 }); return { ok: true, actual: r ? `HTTP ${r.status()}` : null }; }
  if (step.click !== undefined) { await page.locator(step.click).first().click({ timeout: t }); return { ok: true }; }
  if (step.fill !== undefined) { await page.locator(step.fill.selector).first().fill(String(step.fill.value), { timeout: t }); return { ok: true }; }
  if (step.press !== undefined) { await page.locator(step.press.selector).first().press(step.press.key, { timeout: t }); return { ok: true }; }
  if (step.select !== undefined) { await page.locator(step.select.selector).first().selectOption(String(step.select.value), { timeout: t }); return { ok: true }; }
  if (step.check !== undefined) { await page.locator(step.check).first().check({ timeout: t }); return { ok: true }; }
  if (step.wait !== undefined) { await page.waitForTimeout(step.wait); return { ok: true }; }
  if (step.expectText !== undefined) {
    const e = step.expectText;
    return poll(async () => {
      const loc = page.locator(e.selector).first();
      const actual = (await loc.textContent({ timeout: 500 }) || '').trim().replace(/\s+/g, ' ');
      let ok;
      if (e.equals !== undefined) ok = actual === String(e.equals);
      else if (e.contains !== undefined) ok = actual.includes(String(e.contains));
      else ok = new RegExp(e.matches).test(actual);
      return { ok, actual };
    }, t);
  }
  if (step.expectVisible !== undefined) return poll(async () => ({ ok: await page.locator(step.expectVisible).first().isVisible(), actual: 'hidden' }), t);
  if (step.expectHidden !== undefined) return poll(async () => ({ ok: !(await page.locator(step.expectHidden).first().isVisible()), actual: 'visible' }), t);
  if (step.expectCount !== undefined) return poll(async () => { const n = await page.locator(step.expectCount.selector).count(); return { ok: n === step.expectCount.equals, actual: String(n) }; }, t);
  if (step.expectUrl !== undefined) {
    return poll(async () => {
      const u = new URL(page.url());
      const actual = u.pathname + u.search + u.hash;
      const e = step.expectUrl;
      return { ok: e.equals !== undefined ? actual === e.equals : actual.includes(e.contains), actual };
    }, t);
  }
  return { ok: true };
}

module.exports = {
  name: 'playwright',
  validateFlow,
  loadPlaywright,
  describe: (check) => ({ server: check.server.command, flow: check.flow }),
  async run(check, ctx) {
    const pw = loadPlaywright();
    if (!pw) {
      return { status: 'infra', notes: ['Playwright is not installed next to PatchTrial (npm install playwright && npx playwright install chromium)'], tests: [], counts: countTests([]), artifacts: [], proc: null };
    }
    let flow;
    try {
      flow = validateFlow(JSON.parse(fs.readFileSync(check.resolvedFlow, 'utf8')));
    } catch (e) {
      return { status: 'infra', notes: [`invalid flow ${check.flow}: ${e.message}`], tests: [], counts: countTests([]), artifacts: [], proc: null };
    }

    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const service = ctx.startService(check.server.command, { PORT: String(port), HOST: ctx.isolation === 'docker' ? '0.0.0.0' : '127.0.0.1' }, port);
    const ready = await waitForServer(base + check.server.readyPath, { timeoutMs: check.server.readyTimeoutMs, service });
    const artifacts = [];
    const art = (file, type, label, extra = {}) => { artifacts.push({ type, label, path: path.join(ctx.artifactsRel, file), ...extra }); return path.join(ctx.artifactsDir, file); };

    if (!ready.ready) {
      const res = await service.stop();
      return { status: 'infra', notes: [ready.reason], tests: [], counts: countTests([]), artifacts, proc: res };
    }

    const consoleErrors = []; const pageErrors = []; const networkFailures = []; const blocked = [];
    const steps = [];
    let browser; let status = 'passed'; const notes = [];
    const startedAt = Date.now();
    try {
      browser = await pw.chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] });
      const contextOpts = { viewport: check.browser.viewport, deviceScaleFactor: 1, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' };
      if (check.browser.video) contextOpts.recordVideo = { dir: ctx.artifactsDir, size: check.browser.viewport };
      const context = await browser.newContext(contextOpts);
      if (check.browser.trace) await context.tracing.start({ screenshots: true, snapshots: true });
      const origin = new URL(base).origin;
      // Keep evidence local: the page may only talk to the app under test.
      await context.route('**/*', (route) => {
        const u = route.request().url();
        let o = null; try { o = new URL(u).origin; } catch { /* data: etc */ }
        if (o === null || o === 'null' || o === origin || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
        blocked.push({ url: u, method: route.request().method() });
        return route.abort('blockedbyclient');
      });
      const page = await context.newPage();
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const text = m.text();
        if (flow.ignoreConsole.some((r) => r.test(text))) return;
        const loc = m.location();
        consoleErrors.push({ text, url: loc && loc.url ? loc.url.replace(origin, '') : null, line: loc ? loc.lineNumber : null, step: steps.length });
      });
      page.on('pageerror', (e) => pageErrors.push({ message: String(e && e.message || e), stack: e && e.stack ? String(e.stack).split('\n').slice(0, 6).join('\n') : null, step: steps.length }));
      page.on('requestfailed', (r) => {
        const f = r.failure();
        if (f && /ERR_BLOCKED_BY_CLIENT/.test(f.errorText)) return;
        const url = r.url().replace(origin, '');
        if (flow.ignoreNetwork.some((re) => re.test(url))) return;
        networkFailures.push({ url, method: r.method(), error: f ? f.errorText : 'failed', step: steps.length });
      });
      page.on('response', (r) => {
        if (r.status() < 400) return;
        const url = r.url().replace(origin, '');
        if (flow.ignoreNetwork.some((re) => re.test(url))) return;
        networkFailures.push({ url, method: r.request().method(), status: r.status(), step: steps.length });
      });

      let shot = 0;
      for (let i = 0; i < flow.steps.length; i++) {
        if (ctx.signal && ctx.signal.aborted) { status = 'cancelled'; notes.push('cancelled'); break; }
        const step = flow.steps[i];
        const name = describeStep(step);
        const isAssert = Object.keys(step).some((k) => k.startsWith('expect'));
        const rec = { index: i, name, kind: Object.keys(step).find((k) => STEP_KINDS.includes(k)), assertion: isAssert, status: 'passed', actual: null, error: null, durationMs: 0, screenshot: null };
        const t0 = Date.now();
        try {
          if (step.screenshot !== undefined) {
            const file = `${String(++shot).padStart(2, '0')}-${String(step.screenshot).replace(/[^a-z0-9_-]+/gi, '-').slice(0, 40)}.png`;
            await page.screenshot({ path: art(file, 'screenshot', String(step.screenshot), { step: i }), fullPage: true });
            rec.screenshot = artifacts[artifacts.length - 1].path;
          } else {
            const r = await runStep(page, step, flow, base);
            rec.actual = r.actual === undefined ? null : r.actual;
            if (!r.ok) { rec.status = 'failed'; rec.error = r.error || `expected ${name}; actual: ${JSON.stringify(r.actual)}`; }
          }
        } catch (e) {
          rec.status = 'failed';
          rec.error = String(e.message || e).split('\n')[0];
        }
        rec.durationMs = Date.now() - t0;
        steps.push(rec);
        if (rec.status === 'failed') {
          const file = `${String(++shot).padStart(2, '0')}-failure-step-${i + 1}.png`;
          try { await page.screenshot({ path: art(file, 'screenshot', `failure at step ${i + 1}`, { step: i, failure: true }), fullPage: true }); rec.screenshot = artifacts[artifacts.length - 1].path; } catch { /* page gone */ }
          break;
        }
      }
      if (check.browser.trace) {
        await context.tracing.stop({ path: art('trace.zip', 'trace', 'Playwright trace (open with npx playwright show-trace)') });
      }
      const video = page.video();
      await context.close();
      if (video) {
        try {
          const vp = await video.path();
          const dest = art('video.webm', 'video', 'screen recording');
          fs.renameSync(vp, dest);
        } catch { /* video unavailable */ }
      }
    } catch (e) {
      status = 'infra';
      notes.push(`browser automation failed: ${String(e.message || e).split('\n')[0]}`);
    } finally {
      if (browser) await browser.close().catch(() => {});
    }
    const serverRes = await service.stop();

    // Explicit assertions become test results, so they compare base vs head like unit tests.
    const tests = steps.filter((s) => s.assertion || s.status === 'failed').map((s) => ({
      name: `${flow.name} > ${s.name}`, status: s.status, durationMs: s.durationMs, message: s.error,
    }));
    const notRun = flow.steps.slice(steps.length).filter((s) => Object.keys(s).some((k) => k.startsWith('expect')));
    for (const s of notRun) tests.push({ name: `${flow.name} > ${describeStep(s)}`, status: 'skipped', durationMs: null, message: 'not reached because an earlier step failed' });
    if (status !== 'infra' && status !== 'cancelled') {
      if (flow.failOn.consoleErrors) tests.push({ name: `${flow.name} > no console errors`, status: consoleErrors.length ? 'failed' : 'passed', durationMs: null, message: consoleErrors.length ? consoleErrors.map((c) => c.text).join('\n') : null });
      if (flow.failOn.pageErrors) tests.push({ name: `${flow.name} > no uncaught page errors`, status: pageErrors.length ? 'failed' : 'passed', durationMs: null, message: pageErrors.length ? pageErrors.map((c) => c.message).join('\n') : null });
      if (flow.failOn.networkFailures) tests.push({ name: `${flow.name} > no failed network requests`, status: networkFailures.length ? 'failed' : 'passed', durationMs: null, message: networkFailures.length ? networkFailures.map((n) => `${n.method} ${n.url} ${n.status || n.error}`).join('\n') : null });
      const failed = tests.filter((t) => t.status === 'failed');
      if (failed.length) { status = 'failed'; notes.push(`${failed.length} browser assertion(s) failed`); } else notes.push(`${tests.length} browser assertion(s) passed`);
      if (blocked.length) notes.push(`${blocked.length} request(s) to other origins were blocked to keep the run local`);
    }
    return {
      status, notes, tests, counts: countTests(tests), artifacts,
      proc: { ...serverRes, durationMs: Date.now() - startedAt, command: check.server.command },
      browser: { flow: flow.name, steps, consoleErrors, pageErrors, networkFailures, blockedRequests: blocked, baseUrl: '(local, port ' + port + ')' },
    };
  },
};
