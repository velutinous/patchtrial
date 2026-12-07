# Verification model

## Checks

A check is one runnable test definition with an **intent**:

- `fix`: reproduces the reported problem. It should **fail on the base** revision and **pass on the head** revision.
- `guard`: protects existing behaviour. It should **pass on both**.

Every check runs on both revisions with the same definition files, the same command, the same environment and the same limits. Each side gets one status:

| Status | Meaning |
|---|---|
| `passed` / `failed` | The relevant tests passed, or at least one failed |
| `infra` | The check could not run: setup failed, a program was missing, the server never became ready, Playwright was not installed |
| `timeout`, `cancelled` | Killed at its time limit, or the run was cancelled |
| `skipped`, `no-tests`, `missing-tests` | All relevant tests were skipped, nothing ran, or a `requiredTests` name did not run |
| `flaky` | Repeated runs (`--repeat`) disagreed |

## Outcomes per check

| Intent | Base | Head | Outcome |
|---|---|---|---|
| fix | failed | passed | **fixed**: fails before, passes after |
| fix | passed | passed | **not-reproduced**: the check does not demonstrate the problem |
| fix | failed | failed | **still-failing**: the problem is not fixed |
| fix or guard | passed | failed | **regressed** |
| guard | passed | passed | **held** |
| guard | failed | failed | **failing-on-both**: a pre-existing failure, reported but not blamed on the change |
| guard | failed | passed | **improved** |
| any | infra on either side | | **infrastructure-error** |
| any | timeout, skipped, flaky, no tests, missing tests on either side | | **inconclusive** |

## Overall verdict and exit code

Decided in this order; the first that applies wins:

| Verdict | Exit | When |
|---|---|---|
| cancelled | 130 | The run was interrupted |
| integrity-violation | 3 | A blocking integrity flag (by default, any **high** severity flag) |
| infrastructure-error | 4 | Any counted check could not run |
| regression | 2 | Any counted check regressed |
| inconclusive | 5 | Any counted check was inconclusive |
| not-verified | 1 | An independent fix check is still failing or not reproduced, or there is no independent fix check |
| verified | 0 | Every independent fix check is fixed, and every guard held (or failed on both) |

Usage and configuration errors exit 64; internal errors exit 70.

"Counted" checks are guards plus fix checks whose definitions are independent of the change. Integrity violations come first on purpose: when the change weakens verification, the other results need a human to look before anyone trusts them. The report still shows every check, so a reviewer can see, for example, that the pinned regression test still fails.

## Provenance and independence

Each check records where its definition files came from, with a SHA-256 for each file:

- `trusted`: the acceptance folder next to the trusted policy. Independent.
- `base`: the base revision. The file is copied over the head workspace, so the head runs the base's version even if the change edited or deleted it. Independent.
- `head`: the head revision, copied onto the base workspace so both sides run the same test. **Not independent**, unless the file is byte-identical in the base.

With `"candidateTests": { "runner": "node-test" }`, test files the change adds or modifies are discovered and run as an automatic `candidate-tests` check. These results are reported, but a change cannot vouch for itself: candidate-supplied checks never make the verdict `verified`, and with `requireIndependent: true` (the default) at least one independent fix check must pass.

## Identity of a run

The evidence ties every result to:

- the base and head **commit IDs** and **tree IDs**, plus a content hash of each prepared workspace (`workspaceHash`);
- the **configuration hash** and where it came from (file, or base commit);
- each check's **definition hash** (its configuration plus the hashes of its files);
- an **environment hash** over the isolation mode, Docker image, Node version, environment variable names, `env.set` values, limits and setup command;
- **tool versions**: PatchTrial, Node, npm, git, Playwright, and whether `prlimit` was used.

Two runs with equal hashes ran the same checks on the same inputs. The test suite asserts that two runs produce identical outcomes and hashes (`test/reproducibility.test.js`), and the demo repository is built with fixed authors and dates so its commit IDs are the same on every machine.

## Integrity flags

| Rule | Severity | Detects |
|---|---|---|
| `verification-policy-changed` | high | The change edits `patchtrial.json`, the acceptance folder or `.patchtrial/` |
| `reserved-path-used` | high | A revision contains files at the reserved acceptance mount |
| `test-file-deleted` | high | A file matching the test patterns was deleted |
| `test-file-renamed-away` | high | A test file was renamed to a non-test path |
| `test-cases-removed` | high | Fewer `it(`/`test(` declarations in a test file |
| `test-skip-added` | high | Added `.skip`, `.only`, `.todo`, `xit`, `fit`, `{ skip: ... }`, `t.skip()`, runner exclusion flags, and similar |
| `test-script-changed` | high | A `test`, `lint`, `check`, `verify`, `typecheck` or `ci` script in `package.json` changed or was removed |
| `failure-swallowed` | high | Added `\|\| true`, `exit 0`, `continue-on-error: true`, or `if: false` in scripts, YAML or JSON |
| `assertions-removed` | medium | More assertion lines removed than added in a test file |
| `ci-config-changed`, `runner-config-changed` | medium | Changes under `.github/workflows/` or to Jest/Vitest/Playwright/Mocha/c8/tsconfig files |
| `snapshot-changed` | medium | A stored snapshot was rewritten or deleted |
| `suppression-added` | low | New `eslint-disable`, `@ts-ignore`, `@ts-nocheck`, coverage ignores |
| `pinned-test-changed` | info | The change edited or deleted a file pinned to the base (its version was not used) |

`integrity.failOn` chooses which severities block: `high` (default), `medium`, or `never`.

## Limits of integrity detection

- It reads the git diff line by line with patterns for common JavaScript and TypeScript test frameworks. It does not execute or fully parse code.
- Renamed helpers, generated tests, skips computed at run time, and changes hidden in dependencies or binary files can evade it.
- A flag is a reason to look, not proof of bad intent. Deleting an obsolete test or skipping a test that needs a network can be legitimate.
- Weakened assertions that keep the same number of lines (for example an exact value changed to a range) are not detected statically. Independent checks pinned outside the change are the real defence.
- Code under test runs in the same process as its tests and can still subvert them at run time.

## What a "verified" result does not mean

- It means the configured checks failed before and pass after. It does not mean the application is correct, that the fix is the best one, or that untested behaviour still works.
- A screenshot, trace or video is an illustration. Only explicit assertions decide a browser check. The demo includes a change that special-cases the example from the bug report: its screenshot shows the right total, and PatchTrial still reports it as not verified because an independent test with a different basket fails.
