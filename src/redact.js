'use strict';
// Redaction of sensitive values in logs and messages before they are stored as evidence.
// Candidate processes never receive host secrets (see sandbox.buildEnv), so this
// is a second line of defence for secrets that are in the repository itself, in
// test output, or in the host environment of the PatchTrial process.

const PATTERNS = [
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g],
  ['aws-access-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['slack-token', /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g],
  ['stripe-key', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g],
  ['npm-token', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
  ['private-key', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z ]+ )?PRIVATE KEY-----|$)/g],
  ['bearer', /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/g],
  ['url-credentials', /\b([a-z][a-z0-9+.-]*:\/\/)[^\s:@/]+:[^\s@/]+@/gi],
  ['assignment', /\b((?:(?:api[_-]?key|secret|token|passw(?:or)?d|client[_-]?secret)[A-Za-z0-9_]*|auth(?:_?token|orization)?)\s*[=:]\s*)(["']?)[^\s"']{8,}\2/gi],
];

const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE|CREDENTIAL|AUTH|SESSION|COOKIE)/i;

function hostSecretValues(env = process.env) {
  const values = [];
  for (const [name, value] of Object.entries(env)) {
    if (!value || value.length < 8) continue;
    if (SECRET_NAME.test(name)) values.push([name, value]);
  }
  // Longest first so overlapping values redact fully.
  return values.sort((a, b) => b[1].length - a[1].length);
}

function createRedactor({ env = process.env, extraValues = [], pathMap = [] } = {}) {
  const secrets = [...hostSecretValues(env), ...extraValues.filter((v) => v && v.length >= 6).map((v) => ['value', v])];
  const paths = pathMap.filter(([from]) => from && from.length > 1).sort((a, b) => b[0].length - a[0].length);
  let count = 0;
  function redact(input) {
    if (input === null || input === undefined) return input;
    let s = String(input);
    for (const [name, value] of secrets) {
      if (s.includes(value)) { s = s.split(value).join(`[REDACTED:${name}]`); count++; }
    }
    for (const [kind, re] of PATTERNS) {
      s = s.replace(re, (...m) => {
        count++;
        if (kind === 'url-credentials') return `${m[1]}[REDACTED]@`;
        if (kind === 'assignment') return `${m[1]}[REDACTED]`;
        if (kind === 'bearer') return `${m[1]} [REDACTED]`;
        return `[REDACTED:${kind}]`;
      });
    }
    // Replace absolute local paths (workspaces, home) with neutral labels.
    for (const [from, to] of paths) if (s.includes(from)) s = s.split(from).join(to);
    return s;
  }
  redact.count = () => count;
  return redact;
}

module.exports = { createRedactor, PATTERNS };
