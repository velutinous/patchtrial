# Architecture

```
            trusted                                   untrusted
 ┌──────────────────────────┐            ┌───────────────────────────────┐
 │ patchtrial.json + accept-│            │ repository (base and head)     │
 │ ance/ (file, or the BASE │            └──────────────┬────────────────┘
 │ commit; never the head)  │                           │ git archive (no .git, no hooks)
 └────────────┬─────────────┘                           ▼
              │ validate (config.js)        ┌───────────────────────────────┐
              ▼                             │ temp/base        temp/head     │
     ┌─────────────────┐  pin definition    │  + .patchtrial/acceptance/     │
     │ engine.js       │──files to both ───▶│  + base-pinned test files      │
     │  plan, overlay, │  sides, hash them  │  (identical on both sides)     │
     │  run, classify  │                    └──────────────┬────────────────┘
     └───────┬─────────┘                                   │ sandbox.js: scrubbed env,
             │                                             │ process group, timeouts,
             │      runners/ (node-test, command,          │ prlimit, or Docker
             │      playwright) ◀──────────────────────────┘ (no network for checks)
             ▼
   classify.js: per-side status → per-check outcome → verdict + exit code
   integrity.js: diff analysis → flags          redact.js: scrub every string
             ▼
   evidence.json (schema v1) ──▶ report/markdown.js, report/html.js
```

## Modules

| File | Responsibility |
|---|---|
| `src/cli.js` | Argument parsing, commands (`run`, `report`, `comment`, `init`, `validate-config`), exit codes, Ctrl-C handling (first press cancels cleanly, second exits) |
| `src/config.js` | Versioned configuration (`version: 1`): validation with precise errors, defaults, path safety |
| `src/engine.js` | Loads the trusted policy, exports both revisions, pins check files, runs setup and checks, assembles evidence |
| `src/git.js` | Git with hooks, system/global config and external drivers disabled; archive export, diffs, file reads at a commit |
| `src/sandbox.js` | Process and Docker execution: environment from scratch, process-group kill, output cap, prlimit, Docker flags |
| `src/runners/` | The runner registry and the three built-in runners |
| `src/parsers/` | TAP (Node's test runner), JUnit XML, Jest/Vitest JSON |
| `src/classify.js` | The verification model: statuses, outcomes, verdict precedence, per-test comparison |
| `src/integrity.js` | Static detection of weakened verification, with documented limitations |
| `src/redact.js` | Secret and path redaction |
| `src/evidence.js` | Writing reports; structural validation of untrusted evidence |
| `src/report/` | Markdown (pull-request safe) and standalone HTML viewer |

## Runner interface

A runner is an object registered with `require('patchtrial').registerRunner(runner)`:

```js
{
  name: 'my-runner',
  describe(check) { return { argv: [...] }; },       // recorded in the evidence
  async run(check, ctx) {
    // ctx.workspace     absolute path of this revision's prepared workspace
    // ctx.side          'base' | 'head'
    // ctx.exec(argv, { timeoutMs })   run in the sandbox, resolves { exitCode, stdout, stderr, timedOut, cancelled, spawnError, durationMs }
    // ctx.startService(argv, extraEnv, port)   long-running process (a web server) with stop()
    // ctx.artifactsDir / ctx.artifactsRel      where to write screenshots and other files
    // ctx.signal        AbortSignal for cancellation
    return { status, notes, tests: [{ name, status, durationMs, message }], counts, artifacts: [{ type, label, path }], proc };
  },
}
```

`status` is one of `passed`, `failed`, `infra`, `timeout`, `cancelled`, `skipped`, `no-tests`, `missing-tests`. `runners/common.js` has `deriveStatus()`, which turns a process result and parsed tests into a status consistently (for example "exit 0 but a test failed" is a failure, and a missing `requiredTests` name is inconclusive).

## Decisions

| Decision | Why |
|---|---|
| **Node.js, zero runtime dependencies**; Playwright is an optional peer | Supply-chain surface matters for a tool that guards against untrusted changes; the CLI installs in seconds. Node 20.11+ for stable `node:test` and `AbortSignal` support |
| **JSON configuration**, not YAML | Parses with no dependency, has a JSON Schema for editor completion, and has no implicit typing surprises |
| **`git archive` export** instead of worktrees | Worktrees share `.git` (hooks, config) with your checkout; an export shares nothing |
| **Policy from the base commit by default** | The head is what is being judged; letting it define its own judge defeats the point |
| **Pin test files onto both sides** | "Same check on both revisions" must be literally true, and it neutralises deletion and skipping |
| **Candidate tests never decide the verdict** | A change cannot vouch for itself; its tests are still useful evidence, so they run and are shown |
| **Integrity violations take precedence** | When verification is weakened, the remaining results need a human before anyone relies on them |
| **Declarative browser flows (JSON)**, not test scripts | Flows come from trusted policy and do not execute code in PatchTrial's process; they can only visit the app under test |
| **Playwright loaded only from PatchTrial's installation** | Loading it from the workspace would run the candidate's `node_modules` inside the trusted process |
| **Sequential execution** | Deterministic order and resource use; parallel checks can come later with a resource budget |
| **Standalone HTML with inline data** | The report can be attached, archived or opened offline, and a strict CSP is possible |

## Evidence format

`evidence.json` has `schemaVersion: 1` and is described in [`schema/evidence.schema.json`](../schema/evidence.schema.json). Top-level keys: `tool`, `verdict`, `subject` (repository, base, head, changed files), `policy`, `environment`, `setup`, `checks` (with per-run tests, notes, logs, artifacts, browser data), `integrity`, `limitations`, `reproduce`, `redactions`.
