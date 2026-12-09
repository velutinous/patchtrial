# Progress

## Current objective

Release PatchTrial 0.1.0-beta.1: a working, tested, documented verification tool for proposed code changes, published as a public GitHub repository with a beta release.

## Completed

- Research: real complaints, papers and GitHub security guidance, a fair comparison with SWE-bench's harness, DiffTrial, reprocheck, BrowserStack, AVERA and Testora, and a name check ([docs/research.md](docs/research.md)).
- Core: versioned configuration, trusted policy loading (file or base commit), `git archive` workspaces, pinned check definitions with SHA-256 provenance, candidate-test discovery, setup step, sequential checks with repeats, classification, verdicts and exit codes, evidence JSON.
- Runners: `node-test` (TAP), `command` (TAP, JUnit XML, Jest/Vitest JSON, exit code), `playwright` (declarative flows, screenshots, console/page errors, network failures, blocked third-party requests, trace, optional video).
- Execution: scrubbed environment, process-group timeouts and cancellation, output caps, `prlimit`, Docker isolation.
- Integrity detection with documented limits.
- Reports: Markdown (PR-safe), standalone HTML viewer (strict CSP), redaction.
- CLI: `run`, `report`, `comment`, `init`, `validate-config`.
- GitHub Action and example workflows (unprivileged verification, separate comment job).
- Demo shop with five candidate changes and deterministic commit IDs; `npm run demo`.
- Documentation: README, research, verification model, configuration, architecture, security model, GitHub Actions, contributing, security policy, changelog, licence and notices, issue and PR templates.

## Decisions

See [docs/architecture.md](docs/architecture.md#decisions). The main ones: zero runtime dependencies; JSON configuration; policy never read from the head; test files pinned onto both revisions; candidate tests never decide the verdict; integrity violations take precedence; Playwright loaded only from PatchTrial's own installation.

## Test results

Local run on 7 December 2026 (Linux x64, Node 22.23.5, Playwright 1.63.0): 48 tests, 47 passed, 1 skipped. A race in the temp-directory test (parallel test files sharing the system temp folder) was fixed by giving that test its own temp root. A clean install from the packed tarball gives the expected verdicts (genuine fix 0, superficial fix 1 without the browser check, hidden test 3). The skipped test is the Docker isolation test, because this development sandbox has the Docker CLI but no Docker daemon. CI runs it on GitHub-hosted Linux runners with `PATCHTRIAL_REQUIRE_DOCKER=1`, so it cannot be skipped there.

Bugs the tests found and that were fixed before release: artifact links in the HTML report accepted `javascript:` URLs from untrusted evidence; a missing program under `prlimit` was reported as a test failure instead of an infrastructure error; a `file:` dependency to a missing folder did not fail `npm install`, so the demo's environment-failure scenario was rebuilt around an uninstallable registry package; the redactor treated `author: name` as a credential.

Demo (`npm run demo`): all five scenarios give their expected, distinct verdicts (verified 0, not verified 1, verification weakened 3, infrastructure failure 4, regression 2).

## Publication state (9 December 2026)

- Public repository under the signed-in account `velutinous`: https://github.com/velutinous/patchtrial. Source was uploaded through GitHub's web upload page in Chrome in two commits (99 source files, then 24 demo files). Each of the 99 source files was compared byte for byte with the local tree after upload.
- CI passed on both commits (7 of 7 jobs: tests on Linux with Node 20, 22 and 24 and on macOS with Node 22, the demo with process and Docker isolation, the Action, and the packed-tarball install).
- GitHub Pages serves `/docs` from `main`: https://velutinous.github.io/patchtrial/ (a static snapshot of five real demo runs; nothing runs there).
- Description, website link and topics are set.
- Release v0.1.0-beta.1 (pre-release) carries `patchtrial-0.1.0-beta.1.tgz` and `SHA256SUMS`.
- Launch drafts are written and have not been posted.

## Remaining blockers and unverified items

- Docker isolation has only been exercised in CI on GitHub-hosted Linux runners, not on a developer machine, macOS or Windows.
- The npm registry release is not done (no npm account access was granted).

## Next concrete action

Owner review of the launch drafts. After feedback from first users: the pytest runner from the roadmap.
