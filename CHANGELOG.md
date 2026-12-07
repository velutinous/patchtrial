# Changelog

All notable changes are listed here. This project follows [Semantic Versioning](https://semver.org/); before 1.0 the configuration and evidence formats may change, and any change is versioned (`version` in `patchtrial.json`, `schemaVersion` in `evidence.json`).

## 0.1.0-beta.1 (2026-12-07)

First public beta.

- `patchtrial run`: identical checks on base and head in exported workspaces; trusted policy from a file or the base commit; pinned test definitions with SHA-256 provenance; candidate-supplied test discovery.
- Verdicts with exit codes: verified (0), not verified (1), regression (2), integrity violation (3), infrastructure error (4), inconclusive (5), cancelled (130).
- Runners: `node-test`, `command` (TAP, JUnit XML, Jest/Vitest JSON, exit code), `playwright` (declarative flows with screenshots, console and page errors, network failures, blocked third-party requests, trace and optional video).
- Integrity detection: deleted or renamed-away tests, removed test cases and assertions, new skips and focus, changed test scripts, swallowed failures, CI/runner/policy changes, snapshot rewrites, suppressions.
- Process isolation (scrubbed environment, process-group timeouts and cancellation, output caps, prlimit) and Docker isolation (no network for checks, dropped capabilities, read-only root, resource limits).
- Reports: `evidence.json` (schema v1), pull-request-safe Markdown, standalone HTML viewer with a strict CSP; secret and path redaction.
- `--repeat` for flaky-check detection; `report`, `comment`, `init`, `validate-config` commands.
- GitHub Action and example workflows that separate the unprivileged verification job from the commenting job.
- Demo shop with five candidate changes and deterministic commit IDs.
