'use strict';
// Reader for Jest's --json output (Vitest's "json" reporter writes the same shape).

const MAP = { passed: 'passed', failed: 'failed', pending: 'skipped', skipped: 'skipped', disabled: 'skipped', todo: 'todo', focused: 'passed' };

function parseJestJson(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { parsed: false, tests: [] }; }
  if (!data || !Array.isArray(data.testResults)) return { parsed: false, tests: [] };
  const tests = [];
  for (const file of data.testResults) {
    const assertions = file.assertionResults || file.testResults || [];
    for (const a of assertions) {
      const name = a.fullName || [...(a.ancestorTitles || []), a.title].filter(Boolean).join(' > ');
      tests.push({
        name,
        status: MAP[a.status] || 'failed',
        durationMs: typeof a.duration === 'number' ? a.duration : null,
        message: (a.failureMessages || []).join('\n') || null,
        location: file.name || file.testFilePath || null,
      });
    }
    // A file that failed to load has no assertions but a failure message.
    if (!assertions.length && (file.status === 'failed' || file.failureMessage || file.message)) {
      tests.push({ name: `${file.name || 'test file'} (failed to run)`, status: 'failed', durationMs: null, message: file.failureMessage || file.message || null, location: file.name || null });
    }
  }
  return { parsed: true, tests };
}

module.exports = { parseJestJson };
