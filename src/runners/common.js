'use strict';

function countTests(tests) {
  const c = { total: tests.length, passed: 0, failed: 0, skipped: 0, todo: 0 };
  for (const t of tests) c[t.status] = (c[t.status] || 0) + 1;
  return c;
}

function findTest(tests, name) {
  return tests.filter((t) => t.name === name || t.name.endsWith(' > ' + name));
}

/**
 * Turn a process result plus parsed tests into one status:
 * passed | failed | infra | timeout | cancelled | no-tests | skipped | missing-tests
 */
function deriveStatus({ proc, parsed, tests, requiredTests = [], format }) {
  const notes = [];
  if (proc.cancelled) return { status: 'cancelled', notes: ['run was cancelled'] };
  if (proc.spawnError) return { status: 'infra', notes: [proc.spawnError] };
  if (proc.exitCode === 127 && (!tests || !tests.length)) return { status: 'infra', notes: ['exit status 127: the command or one of its programs was not found'] };
  if (proc.timedOut) return { status: 'timeout', notes: ['run exceeded its time limit and was killed'] };
  if (proc.signal && proc.exitCode === null) notes.push(`terminated by signal ${proc.signal}`);

  if (format === 'exit-code') {
    return { status: proc.exitCode === 0 ? 'passed' : 'failed', notes: [...notes, `judged by exit status only (${proc.exitCode}); no per-test results`] };
  }
  if (!parsed) {
    if (proc.exitCode === 0) return { status: 'no-tests', notes: [...notes, 'exit status 0 but no test results could be read'] };
    return { status: 'failed', notes: [...notes, `exit status ${proc.exitCode} and no test results could be read`] };
  }

  let relevant = tests;
  if (requiredTests.length) {
    relevant = [];
    const missing = [];
    for (const name of requiredTests) {
      const found = findTest(tests, name);
      if (!found.length) missing.push(name); else relevant.push(...found);
    }
    if (missing.length) return { status: 'missing-tests', notes: [...notes, `required test(s) did not run: ${missing.map((m) => JSON.stringify(m)).join(', ')}`] };
  }
  const c = countTests(relevant);
  if (c.failed > 0) {
    if (proc.exitCode === 0) notes.push('the process exited 0 even though tests failed (is a failure being swallowed?)');
    return { status: 'failed', notes: [...notes, `${c.failed} of ${c.total} relevant test(s) failed`] };
  }
  if (c.passed === 0) {
    if (c.skipped + c.todo > 0) return { status: 'skipped', notes: [...notes, `all ${c.total} relevant test(s) were skipped or todo`] };
    if (proc.exitCode !== 0) return { status: 'failed', notes: [...notes, `exit status ${proc.exitCode} and no test ran`] };
    return { status: 'no-tests', notes: [...notes, 'no tests ran'] };
  }
  if (c.skipped + c.todo > 0) notes.push(`${c.skipped + c.todo} relevant test(s) skipped or todo`);
  if (proc.exitCode !== 0) {
    if (requiredTests.length) {
      notes.push(`required tests passed; the process exited ${proc.exitCode} because of other tests or errors`);
      return { status: 'passed', notes };
    }
    return { status: 'failed', notes: [...notes, `all parsed tests passed but the process exited ${proc.exitCode}`] };
  }
  return { status: 'passed', notes: [...notes, `${c.passed} of ${c.total} relevant test(s) passed`] };
}

module.exports = { deriveStatus, countTests, findTest };
