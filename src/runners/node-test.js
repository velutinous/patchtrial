'use strict';
// Runner for Node's built-in test runner (node:test), reading its TAP output.
const { parseTap } = require('../parsers/tap');
const { deriveStatus, countTests } = require('./common');

module.exports = {
  name: 'node-test',
  describe: (check) => ({ argv: ['node', '--test', '--test-reporter=tap', ...check.args, ...check.resolvedFiles] }),
  async run(check, ctx) {
    const argv = ['node', '--test', '--test-reporter=tap', ...check.args, ...check.resolvedFiles];
    const proc = await ctx.exec(argv, { timeoutMs: check.timeoutMs });
    const { parsed, tests } = parseTap(proc.stdout);
    const d = deriveStatus({ proc, parsed, tests, requiredTests: check.requiredTests, format: 'tap' });
    return { status: d.status, notes: d.notes, proc, tests, counts: countTests(tests), artifacts: [] };
  },
};
