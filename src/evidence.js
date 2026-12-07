'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { renderMarkdown } = require('./report/markdown');
const { renderHtml } = require('./report/html');

const FORMATS = ['json', 'md', 'html'];

function writeReports(evidence, outDir, formats = FORMATS) {
  fs.mkdirSync(outDir, { recursive: true });
  const written = {};
  if (formats.includes('json')) {
    written.json = path.join(outDir, 'evidence.json');
    fs.writeFileSync(written.json, JSON.stringify(evidence, null, 2) + '\n');
  }
  if (formats.includes('md')) {
    written.md = path.join(outDir, 'report.md');
    fs.writeFileSync(written.md, renderMarkdown(evidence));
  }
  if (formats.includes('html')) {
    written.html = path.join(outDir, 'report.html');
    fs.writeFileSync(written.html, renderHtml(evidence, { outDir }));
  }
  return written;
}

const VERDICT_STATUSES = ['verified', 'not-verified', 'regression', 'integrity-violation', 'infrastructure-error', 'inconclusive', 'cancelled'];
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/**
 * Structural validation of an evidence file that may have been produced by an
 * untrusted job (for example a pull_request workflow). Throws on anything odd.
 */
function validateEvidence(ev) {
  const fail = (m) => { throw new Error(`invalid evidence: ${m}`); };
  if (!ev || typeof ev !== 'object') fail('not an object');
  if (ev.schemaVersion !== 1) fail('unsupported schemaVersion');
  if (!ev.verdict || !VERDICT_STATUSES.includes(ev.verdict.status)) fail('unknown verdict status');
  if (!Number.isInteger(ev.verdict.exitCode)) fail('verdict.exitCode must be an integer');
  if (!Array.isArray(ev.verdict.reasons) || !ev.verdict.reasons.every((r) => typeof r === 'string')) fail('verdict.reasons must be strings');
  for (const side of ['base', 'head']) {
    if (!ev.subject || !ev.subject[side] || !SHA.test(ev.subject[side].commit)) fail(`subject.${side}.commit must be a full commit id`);
  }
  if (!Array.isArray(ev.checks) || ev.checks.length > 500) fail('checks must be an array of at most 500');
  for (const c of ev.checks) {
    if (typeof c.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(c.id)) fail('bad check id');
    if (!c.provenance || typeof c.provenance.independent !== 'boolean') fail(`check ${c.id}: provenance missing`);
    if (!Array.isArray(c.tests)) fail(`check ${c.id}: tests must be an array`);
    for (const side of ['base', 'head']) if (!c[side] || !Array.isArray(c[side].runs)) fail(`check ${c.id}: ${side} runs missing`);
  }
  if (!ev.integrity || !Array.isArray(ev.integrity.flags)) fail('integrity.flags missing');
  if (!Array.isArray(ev.limitations)) fail('limitations missing');
  return ev;
}

function readEvidenceFile(file, maxBytes = 64 * 1024 * 1024) {
  const st = fs.lstatSync(file);
  if (!st.isFile()) throw new Error(`${file} is not a regular file`);
  if (st.size > maxBytes) throw new Error(`${file} is larger than ${maxBytes} bytes`);
  return validateEvidence(JSON.parse(fs.readFileSync(file, 'utf8')));
}

module.exports = { writeReports, validateEvidence, readEvidenceFile, FORMATS };
