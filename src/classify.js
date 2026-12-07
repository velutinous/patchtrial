'use strict';
// Verification model: compare one check's outcome on the base and head revisions.

/** Collapse a runner status into PASS / FAIL / INFRA / INCONCLUSIVE. */
function sideClass(status) {
  if (status === 'passed') return 'PASS';
  if (status === 'failed') return 'FAIL';
  if (status === 'infra') return 'INFRA';
  return 'INCONCLUSIVE'; // timeout, cancelled, no-tests, skipped, missing-tests, flaky
}

/** Combine repeated runs of one check on one revision. Disagreement = flaky. */
function combineRuns(runs) {
  const statuses = runs.map((r) => r.status);
  if (statuses.includes('cancelled')) return 'cancelled';
  if (statuses.includes('infra')) return 'infra';
  const uniq = [...new Set(statuses)];
  if (uniq.length === 1) return uniq[0];
  if (uniq.every((s) => s === 'passed' || s === 'failed')) return 'flaky';
  return statuses.find((s) => s !== 'passed' && s !== 'failed') || 'flaky';
}

const OUTCOMES = {
  fixed: { label: 'Fails before, passes after', good: true },
  'not-reproduced': { label: 'Passes on both: the check does not demonstrate the problem', good: false },
  'still-failing': { label: 'Fails on both: the problem is not fixed', good: false },
  regressed: { label: 'Passes before, fails after: regression', good: false },
  held: { label: 'Passes on both: no regression', good: true },
  'failing-on-both': { label: 'Fails on both: pre-existing failure, not caused by the change', good: null },
  improved: { label: 'Fails before, passes after', good: true },
  'infrastructure-error': { label: 'Infrastructure failure: the check could not run', good: null },
  inconclusive: { label: 'Inconclusive: skipped, timed out, flaky or no tests ran', good: null },
  cancelled: { label: 'Cancelled', good: null },
};

function classifyCheck(intent, baseStatus, headStatus) {
  if (baseStatus === 'cancelled' || headStatus === 'cancelled') return 'cancelled';
  const b = sideClass(baseStatus); const h = sideClass(headStatus);
  if (b === 'INFRA' || h === 'INFRA') return 'infrastructure-error';
  if (b === 'INCONCLUSIVE' || h === 'INCONCLUSIVE') return 'inconclusive';
  if (intent === 'fix') {
    if (b === 'FAIL' && h === 'PASS') return 'fixed';
    if (b === 'PASS' && h === 'PASS') return 'not-reproduced';
    if (b === 'FAIL' && h === 'FAIL') return 'still-failing';
    return 'regressed';
  }
  if (b === 'PASS' && h === 'PASS') return 'held';
  if (b === 'PASS' && h === 'FAIL') return 'regressed';
  if (b === 'FAIL' && h === 'FAIL') return 'failing-on-both';
  return 'improved';
}

/** Per-test comparison between revisions (names present on either side). */
function compareTests(baseTests, headTests) {
  const map = new Map();
  for (const t of baseTests) map.set(t.name, { name: t.name, base: t.status, head: 'absent' });
  for (const t of headTests) {
    const e = map.get(t.name) || { name: t.name, base: 'absent', head: null };
    e.head = t.status; map.set(t.name, e);
  }
  const rows = [...map.values()];
  for (const r of rows) {
    if (r.base === r.head) r.change = 'same';
    else if (r.base === 'failed' && r.head === 'passed') r.change = 'fixed';
    else if (r.base === 'passed' && r.head === 'failed') r.change = 'broke';
    else if (r.head === 'absent') r.change = 'disappeared';
    else if (r.base === 'absent') r.change = 'new';
    else r.change = 'changed';
  }
  return rows;
}

const VERDICTS = {
  verified: { exitCode: 0, title: 'Verified' },
  'not-verified': { exitCode: 1, title: 'Not verified' },
  regression: { exitCode: 2, title: 'Regression detected' },
  'integrity-violation': { exitCode: 3, title: 'Verification was weakened' },
  'infrastructure-error': { exitCode: 4, title: 'Infrastructure failure' },
  inconclusive: { exitCode: 5, title: 'Inconclusive' },
  cancelled: { exitCode: 130, title: 'Cancelled' },
};

/**
 * Overall verdict. Precedence: cancelled > integrity violation > infrastructure >
 * regression > inconclusive > not verified > verified.
 */
function decideVerdict(checks, { blocking = [], requireIndependent = true } = {}) {
  const reasons = [];
  // Checks built only from candidate-supplied tests are reported, but they never
  // decide the verdict: a change cannot vouch for itself.
  const counted = checks.filter((c) => c.provenance.independent || c.intent === 'guard');
  const informational = checks.filter((c) => !counted.includes(c));
  const by = (o) => counted.filter((c) => c.outcome === o);
  if (checks.some((c) => c.outcome === 'cancelled')) return { status: 'cancelled', reasons: ['the run was cancelled before all checks finished'] };
  if (blocking.length) {
    reasons.push(...blocking.map((f) => `${f.rule}: ${f.message}${f.file ? ` (${f.file}${f.line ? ':' + f.line : ''})` : ''}`));
    return { status: 'integrity-violation', reasons };
  }
  if (by('infrastructure-error').length) return { status: 'infrastructure-error', reasons: by('infrastructure-error').map((c) => `${c.id}: ${c.explanation}`) };
  if (by('regressed').length) return { status: 'regression', reasons: by('regressed').map((c) => `${c.id}: passed on the base revision and fails on the head revision`) };
  if (by('inconclusive').length) return { status: 'inconclusive', reasons: by('inconclusive').map((c) => `${c.id}: ${c.explanation}`) };

  const notes = informational.map((c) => `${c.id} (candidate-supplied, not counted): ${c.outcomeLabel.toLowerCase()}`);
  const fixChecks = counted.filter((c) => c.intent === 'fix');
  for (const c of fixChecks) {
    if (c.outcome === 'still-failing') reasons.push(`${c.id}: fails on both revisions, so the problem is not fixed`);
    if (c.outcome === 'not-reproduced') reasons.push(`${c.id}: passes on both revisions, so it does not show that anything was fixed`);
  }
  if (reasons.length) return { status: 'not-verified', reasons: [...reasons, ...notes] };
  if (!fixChecks.length) {
    const why = checks.some((c) => c.intent === 'fix')
      ? (requireIndependent ? 'every fix check uses tests supplied by the candidate change itself; at least one independent check (trusted or pinned to the base revision) is required' : 'no fix check produced independent evidence')
      : 'no "fix" check is configured: guard checks alone cannot show a fix';
    return { status: 'not-verified', reasons: [why, ...notes] };
  }
  const failingGuards = by('failing-on-both').map((c) => `${c.id}: fails on both revisions (pre-existing, not caused by this change)`);
  return { status: 'verified', reasons: [`${fixChecks.filter((c) => c.outcome === 'fixed').length} independent fix check(s) fail on the base revision and pass on the head revision`, ...failingGuards, ...notes] };
}

module.exports = { classifyCheck, combineRuns, compareTests, decideVerdict, sideClass, OUTCOMES, VERDICTS };
