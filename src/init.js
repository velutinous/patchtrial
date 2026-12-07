'use strict';
const fs = require('node:fs');
const path = require('node:path');

const CONFIG = {
  $schema: 'https://raw.githubusercontent.com/velutinous/patchtrial/main/schema/config.schema.json',
  version: 1,
  description: 'Describe the problem this policy verifies.',
  setup: { command: ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'] },
  acceptance: { dir: 'acceptance' },
  checks: [
    { id: 'reported-bug', intent: 'fix', runner: 'node-test', source: 'trusted', files: ['reported-bug.test.js'], description: 'Reproduces the reported problem. Must fail before the change and pass after it.' },
    { id: 'existing-suite', intent: 'guard', runner: 'command', source: 'base', command: ['npm', 'test', '--silent'], results: { format: 'exit-code' }, description: 'The project\'s own tests must keep passing.' },
  ],
  limits: { timeoutMs: 120000 },
};

const TEST = `'use strict';
// Trusted acceptance test. PatchTrial copies this file into both revisions at
// .patchtrial/acceptance/, so import the code under test relative to that path.
const test = require('node:test');
const assert = require('node:assert/strict');

test('describe the expected behaviour', () => {
  // const { thing } = require('../../src/thing.js');
  // assert.equal(thing(input), expected);
  assert.ok(true, 'replace with a real reproduction of the bug');
});
`;

function init(dir, io) {
  const cfgPath = path.join(dir, 'patchtrial.json');
  if (fs.existsSync(cfgPath)) { io.err(`patchtrial: ${cfgPath} already exists`); return 64; }
  fs.mkdirSync(path.join(dir, 'acceptance'), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(CONFIG, null, 2) + '\n');
  const t = path.join(dir, 'acceptance', 'reported-bug.test.js');
  if (!fs.existsSync(t)) fs.writeFileSync(t, TEST);
  io.err(`wrote ${cfgPath} and ${t}`);
  io.err('Keep this policy outside the change you are verifying: commit it to your base branch, or pass --config from a trusted checkout.');
  return 0;
}

module.exports = { init, CONFIG };
