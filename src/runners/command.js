'use strict';
// Generic runner: any argv command, with results read as TAP (stdout), JUnit XML,
// Jest/Vitest JSON, or the exit status alone. Covers Jest, Vitest, Mocha and others.
const fs = require('node:fs');
const { parseTap } = require('../parsers/tap');
const { parseJUnit } = require('../parsers/junit');
const { parseJestJson } = require('../parsers/jest-json');
const { deriveStatus, countTests } = require('./common');
const { safeJoin } = require('../util');

const MAX_RESULTS_BYTES = 50 * 1024 * 1024;

function readResults(ws, rel) {
  const p = safeJoin(ws, rel);
  let st;
  try { st = fs.lstatSync(p); } catch { return null; }
  if (!st.isFile()) return null; // refuses symlinks that could point outside the workspace
  if (st.size > MAX_RESULTS_BYTES) throw new Error(`results file is larger than ${MAX_RESULTS_BYTES} bytes`);
  return fs.readFileSync(p, 'utf8');
}

module.exports = {
  name: 'command',
  describe: (check) => ({ argv: check.command, results: check.results }),
  async run(check, ctx) {
    const { format, path: resultsPath } = check.results;
    if (resultsPath) fs.rmSync(safeJoin(ctx.workspace, resultsPath), { force: true });
    const proc = await ctx.exec(check.command, { timeoutMs: check.timeoutMs });
    let parsed = false; let tests = [];
    if (format === 'tap') ({ parsed, tests } = parseTap(proc.stdout));
    else if (format === 'junit' || format === 'jest-json') {
      const text = readResults(ctx.workspace, resultsPath);
      if (text !== null) ({ parsed, tests } = format === 'junit' ? parseJUnit(text) : parseJestJson(text));
    } else {
      tests = [{ name: check.id, status: proc.exitCode === 0 ? 'passed' : 'failed', durationMs: proc.durationMs, message: null }];
      parsed = true;
    }
    const d = deriveStatus({ proc, parsed, tests, requiredTests: format === 'exit-code' ? [] : check.requiredTests, format });
    return { status: d.status, notes: d.notes, proc, tests, counts: countTests(tests), artifacts: [] };
  },
};
