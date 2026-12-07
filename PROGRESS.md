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

## Publication state (7 December 2026)

- Public repository created in Chrome under the signed-in account `velutinous`: https://github.com/velutinous/patchtrial (empty so far).
- The upload goes through GitHub's web upload page in Chrome. The tree is 97 files, under the 100-file limit, so it is one batch. Files are passed into the page as a checksummed gzip archive because this machine cannot drag files from the owner's PC.
- The static GitHub Pages demo was dropped from this release to keep the browser upload small. The demo is reproducible with `npm run demo`, and the README screenshots are real runs, downscaled.
- The repository description has typos from dropped keystrokes and needs correcting in About.
- Release assets are ready: `patchtrial-0.1.0-beta.1.tgz` (sha256 27615f87a217…), `SHA256SUMS`, release notes and launch drafts (not posted).

## Remaining blockers and unverified items

- The Chrome extension stopped responding mid-upload. The owner's PC must be awake with Chrome open and the extension signed in.
- Docker isolation has only been exercised in CI, not on this machine.
- The npm registry release is not done (no npm account access was granted).

## Next concrete action

Once Chrome is reachable again: upload the 97 files on the upload page, verify `.github/workflows` arrived, fix the description, add topics, watch CI and fix failures, then create release v0.1.0-beta.1 (pre-release) with the tarball and SHA256SUMS.
