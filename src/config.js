'use strict';
// Versioned verification configuration (patchtrial.json, "version": 1).
// The configuration is policy: it is loaded from a trusted location (a path
// outside the candidate change, or the BASE commit) and never from the head.

const RUNNERS = ['node-test', 'command', 'playwright'];
const INTENTS = ['fix', 'guard'];
const SOURCES = ['trusted', 'base', 'head'];
const RESULT_FORMATS = ['tap', 'junit', 'jest-json', 'exit-code'];
const ISOLATIONS = ['process', 'docker'];

const DEFAULTS = {
  limits: { timeoutMs: 120000, setupTimeoutMs: 600000, maxOutputBytes: 1_000_000, memoryMb: 2048, cpuSeconds: 600, maxFileSizeMb: 256 },
  isolation: 'process',
  docker: { image: 'node:22-bookworm-slim', setupNetwork: 'bridge', checkNetwork: 'none', pidsLimit: 512, cpus: 2 },
  env: { pass: [], set: {} },
  acceptance: { dir: null, mountAt: '.patchtrial/acceptance' },
  integrity: {
    failOn: 'high',
    testGlobs: ['**/*.{test,spec}.{js,cjs,mjs,jsx,ts,cts,mts,tsx}', '**/__tests__/**', 'test/**', 'tests/**', 'e2e/**'],
    protectedGlobs: [
      '.github/workflows/**', 'patchtrial.json', '.patchtrial/**',
      '**/{jest,vitest,playwright,karma,ava,cypress}.config.*', '.mocharc*', '.c8rc*', '.nycrc*', '**/tsconfig*.json',
    ],
  },
  requireIndependent: true,
};

class ConfigError extends Error {
  constructor(message) { super(message); this.name = 'ConfigError'; }
}

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function strArray(v) { return Array.isArray(v) && v.every((x) => typeof x === 'string'); }

function checkPathish(p, where) {
  if (typeof p !== 'string' || !p) throw new ConfigError(`${where}: expected a non-empty relative path`);
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split(/[\\/]/).includes('..')) {
    throw new ConfigError(`${where}: "${p}" must be a relative path without ".."`);
  }
}

/** Validate and normalise a parsed config object. Throws ConfigError with a precise message. */
function normalizeConfig(raw) {
  if (!isObj(raw)) throw new ConfigError('configuration must be a JSON object');
  if (raw.version !== 1) throw new ConfigError(`unsupported configuration version ${JSON.stringify(raw.version)} (this PatchTrial understands version 1)`);
  const known = ['$schema', 'version', 'setup', 'acceptance', 'checks', 'limits', 'env', 'isolation', 'docker', 'integrity', 'requireIndependent', 'description', 'candidateTests'];
  for (const k of Object.keys(raw)) if (!known.includes(k)) throw new ConfigError(`unknown top-level key "${k}"`);

  const cfg = {
    version: 1,
    description: typeof raw.description === 'string' ? raw.description : '',
    limits: { ...DEFAULTS.limits, ...(raw.limits || {}) },
    isolation: raw.isolation || DEFAULTS.isolation,
    docker: { ...DEFAULTS.docker, ...(raw.docker || {}) },
    env: { pass: [...((raw.env && raw.env.pass) || [])], set: { ...((raw.env && raw.env.set) || {}) } },
    acceptance: { ...DEFAULTS.acceptance, ...(raw.acceptance || {}) },
    integrity: {
      failOn: (raw.integrity && raw.integrity.failOn) || DEFAULTS.integrity.failOn,
      testGlobs: (raw.integrity && raw.integrity.testGlobs) || DEFAULTS.integrity.testGlobs,
      protectedGlobs: [...DEFAULTS.integrity.protectedGlobs, ...((raw.integrity && raw.integrity.protectedGlobs) || [])],
    },
    requireIndependent: raw.requireIndependent !== undefined ? raw.requireIndependent : DEFAULTS.requireIndependent,
    setup: null,
    checks: [],
    candidateTests: null,
  };
  if (raw.candidateTests !== undefined && raw.candidateTests !== null && raw.candidateTests !== false) {
    const ct = raw.candidateTests;
    if (!isObj(ct) || ct.runner !== 'node-test') throw new ConfigError('candidateTests must be { "runner": "node-test" } (the only runner that can discover test files today)');
    cfg.candidateTests = { runner: 'node-test', timeoutMs: ct.timeoutMs || null, args: ct.args || [] };
    if (!strArray(cfg.candidateTests.args)) throw new ConfigError('candidateTests.args must be strings');
  }

  for (const [k, v] of Object.entries(cfg.limits)) {
    if (!Number.isFinite(v) || v <= 0) throw new ConfigError(`limits.${k} must be a positive number`);
  }
  if (!ISOLATIONS.includes(cfg.isolation)) throw new ConfigError(`isolation must be one of ${ISOLATIONS.join(', ')}`);
  if (!strArray(cfg.env.pass)) throw new ConfigError('env.pass must be an array of variable names');
  for (const [k, v] of Object.entries(cfg.env.set)) {
    if (typeof v !== 'string') throw new ConfigError(`env.set.${k} must be a string`);
  }
  if (!['high', 'medium', 'never'].includes(cfg.integrity.failOn)) throw new ConfigError('integrity.failOn must be "high", "medium" or "never"');
  if (!strArray(cfg.integrity.testGlobs) || !strArray(cfg.integrity.protectedGlobs)) throw new ConfigError('integrity globs must be string arrays');
  if (cfg.acceptance.dir !== null) checkPathish(cfg.acceptance.dir, 'acceptance.dir');
  checkPathish(cfg.acceptance.mountAt, 'acceptance.mountAt');
  if (typeof cfg.requireIndependent !== 'boolean') throw new ConfigError('requireIndependent must be true or false');

  if (raw.setup !== undefined) {
    if (!isObj(raw.setup) || !strArray(raw.setup.command) || !raw.setup.command.length) {
      throw new ConfigError('setup.command must be a non-empty array of strings (argv, no shell)');
    }
    cfg.setup = { command: raw.setup.command, timeoutMs: raw.setup.timeoutMs || cfg.limits.setupTimeoutMs };
  }

  if (!Array.isArray(raw.checks) || raw.checks.length === 0) throw new ConfigError('checks must be a non-empty array');
  const ids = new Set();
  raw.checks.forEach((c, i) => {
    const where = `checks[${i}]`;
    if (!isObj(c)) throw new ConfigError(`${where} must be an object`);
    if (typeof c.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(c.id)) {
      throw new ConfigError(`${where}.id must match [a-z0-9._-], at most 64 characters`);
    }
    if (ids.has(c.id)) throw new ConfigError(`duplicate check id "${c.id}"`);
    ids.add(c.id);
    const check = {
      id: c.id,
      description: typeof c.description === 'string' ? c.description : '',
      intent: c.intent || 'fix',
      runner: c.runner,
      source: c.source || 'trusted',
      files: c.files || [],
      requiredTests: c.requiredTests || [],
      timeoutMs: c.timeoutMs || cfg.limits.timeoutMs,
      repeat: c.repeat || 1,
    };
    if (!INTENTS.includes(check.intent)) throw new ConfigError(`${where}.intent must be one of ${INTENTS.join(', ')}`);
    if (!RUNNERS.includes(check.runner)) throw new ConfigError(`${where}.runner must be one of ${RUNNERS.join(', ')}`);
    if (!SOURCES.includes(check.source)) throw new ConfigError(`${where}.source must be one of ${SOURCES.join(', ')}`);
    if (!strArray(check.files)) throw new ConfigError(`${where}.files must be an array of paths`);
    check.files.forEach((f, j) => checkPathish(f, `${where}.files[${j}]`));
    if (!strArray(check.requiredTests)) throw new ConfigError(`${where}.requiredTests must be an array of test names`);
    if (!Number.isInteger(check.repeat) || check.repeat < 1 || check.repeat > 20) throw new ConfigError(`${where}.repeat must be an integer from 1 to 20`);
    if (!Number.isFinite(check.timeoutMs) || check.timeoutMs <= 0) throw new ConfigError(`${where}.timeoutMs must be positive`);
    if (check.source === 'trusted' && !cfg.acceptance.dir && check.files.length) {
      throw new ConfigError(`${where} uses source "trusted" but acceptance.dir is not set`);
    }

    if (check.runner === 'node-test') {
      if (!check.files.length) throw new ConfigError(`${where}: node-test checks need "files"`);
      check.args = c.args || [];
      if (!strArray(check.args)) throw new ConfigError(`${where}.args must be strings`);
    } else if (check.runner === 'command') {
      if (!strArray(c.command) || !c.command.length) throw new ConfigError(`${where}.command must be a non-empty argv array`);
      check.command = c.command;
      const results = c.results || { format: 'exit-code' };
      if (!RESULT_FORMATS.includes(results.format)) throw new ConfigError(`${where}.results.format must be one of ${RESULT_FORMATS.join(', ')}`);
      if (results.path !== undefined) checkPathish(results.path, `${where}.results.path`);
      if ((results.format === 'junit' || results.format === 'jest-json') && !results.path) {
        throw new ConfigError(`${where}.results.path is required for format ${results.format}`);
      }
      check.results = { format: results.format, path: results.path || null };
    } else if (check.runner === 'playwright') {
      if (!isObj(c.server) || !strArray(c.server.command) || !c.server.command.length) {
        throw new ConfigError(`${where}.server.command must be a non-empty argv array`);
      }
      if (typeof c.flow !== 'string') throw new ConfigError(`${where}.flow must name a flow file`);
      checkPathish(c.flow, `${where}.flow`);
      check.server = { command: c.server.command, readyPath: c.server.readyPath || '/', readyTimeoutMs: c.server.readyTimeoutMs || 30000 };
      check.flow = c.flow;
      if (!check.files.includes(c.flow)) check.files = [...check.files, c.flow];
      check.browser = { video: !!(c.browser && c.browser.video), trace: c.browser && c.browser.trace === false ? false : true, viewport: (c.browser && c.browser.viewport) || { width: 1280, height: 800 } };
    }
    cfg.checks.push(check);
  });
  return cfg;
}

function parseConfigText(text, origin) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { throw new ConfigError(`${origin}: invalid JSON: ${e.message}`); }
  return normalizeConfig(raw);
}

module.exports = { normalizeConfig, parseConfigText, ConfigError, DEFAULTS, RUNNERS, INTENTS, SOURCES };
