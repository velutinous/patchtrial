# PatchTrial

**Check whether a proposed change, including one written by an AI agent, actually fixes the reported problem before you merge it.**

PatchTrial runs the same independent checks on the base commit and the proposed commit, in isolated workspaces, and reports what failed before, what passes after, what regressed, and what remains unverified. It notices when a change deletes, skips or rewires the tests that were supposed to judge it, and it never lets a change vouch for itself.

[![CI](https://github.com/velutinous/patchtrial/actions/workflows/ci.yml/badge.svg)](https://github.com/velutinous/patchtrial/actions/workflows/ci.yml)
![Status: beta](https://img.shields.io/badge/status-beta-orange)
![Node 20.11+](https://img.shields.io/badge/node-%E2%89%A520.11-3c873a)
![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-blue)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-lightgrey)](LICENSE)

**[Live demonstration reports](https://velutinous.github.io/patchtrial/)**: a static snapshot of five real runs, published with GitHub Pages. Pages only hosts the HTML; nothing runs there.

![A PatchTrial report: the change is not verified because an independent acceptance test still fails, even though the candidate's own test and the browser flow pass](docs/images/report-superficial.png)

## Why

A green test run is weak evidence that a fix is right. A study of SWE-bench found that 29.6% of patches the harness accepted behave differently from the reference fix ([arXiv 2503.15223](https://arxiv.org/abs/2503.15223)), and developers report agents that delete failing tests, special-case the example in the bug report, or edit CI to skip what they cannot pass ([typia](https://typia.io/blog/ai-deleted-my-tests-and-said-all-tests-pass/)). Tools such as SWE-bench's harness, DiffTrial and reprocheck already compare base and head; PatchTrial adds the parts that make the comparison trustworthy when the change is untrusted. See [docs/research.md](docs/research.md) for sources and a fair comparison.

## What it does

- **Same check on both revisions.** Each revision is exported with `git archive` into its own temporary workspace. Test definitions come from a trusted folder or are pinned from the base revision and copied over the head, so both sides run byte-identical checks, recorded with SHA-256 hashes.
- **Policy the change cannot edit.** `patchtrial.json` is read from a trusted path or from the **base** commit, never from the head.
- **Provenance.** Tests the change adds are run on both sides and reported, but marked *candidate-supplied*: they can never verify the change alone.
- **Tamper detection.** Deleted tests, dropped test cases and assertions, new `skip`/`only`/`todo`, changed `test` scripts, `|| true` and `continue-on-error`, CI and runner config changes, with file and line, plus an honest list of what this cannot detect.
- **Per-test evidence.** Parses Node's TAP, JUnit XML and Jest/Vitest JSON; shows which tests changed status; requires named tests to actually run; catches "exit 0 but tests failed".
- **Browser evidence.** Declarative Playwright flows against the candidate's own server: assertions, screenshots, console errors, uncaught page errors, failed requests, blocked third-party requests and a trace, each tied to its check. Only assertions decide; a screenshot is never treated as proof.
- **Distinct outcomes** with documented exit codes: verified, not verified, regression, verification weakened, infrastructure failure, inconclusive.
- **Constrained execution.** A scrubbed environment with no host secrets, process-group timeouts and cancellation, output caps and rlimits, or Docker with no network, dropped capabilities and memory/CPU/PID limits.
- **Reports.** `evidence.json` (versioned schema), a pull-request-safe Markdown summary, and a standalone HTML evidence viewer with a strict Content-Security-Policy. All content is escaped and secrets are redacted.
- **GitHub Actions** integration that keeps candidate code in an unprivileged `pull_request` job and posts comments from a separate job that treats the evidence as data.

## Install

Node.js 20.11 or newer. PatchTrial has no runtime dependencies; Playwright is optional and only needed for browser checks.

```sh
# From the beta release tarball
npm install -g https://github.com/velutinous/patchtrial/releases/download/v0.1.0-beta.1/patchtrial-0.1.0-beta.1.tgz

# Or from source
git clone https://github.com/velutinous/patchtrial && cd patchtrial && npm install -g .

# Browser checks (optional)
npm install -g playwright@1.63.0 && npx playwright install chromium
```

The package is not on the npm registry yet.

## Quick start

```sh
patchtrial init --dir policy            # writes policy/patchtrial.json and an acceptance test
# edit policy/acceptance/reported-bug.test.js so it reproduces the bug
patchtrial run --repo . --base main --head my-fix-branch --config policy/patchtrial.json
```

Or commit `patchtrial.json` and `acceptance/` to your main branch and omit `--config`: PatchTrial then reads the policy from the base commit.

## Try the demonstration

The demo is a small shop basket with a real bug (the `SAVE10` code only discounts the first line) and five candidate changes. The repository is rebuilt with fixed authors and dates, so the commit IDs below are the same on your machine.

```sh
git clone https://github.com/velutinous/patchtrial && cd patchtrial
npm ci && npx playwright install chromium
npm run demo -- --out demo-out          # runs all five and writes demo-out/index.html
```

| Candidate change | What it does | PatchTrial verdict | Exit |
|---|---|---|---|
| `agent/genuine-fix` | Discounts the subtotal instead of the first line | **Verified** | 0 |
| `agent/superficial-fix` | Special-cases the exact basket from the bug report; its own test and the browser screenshot look right | **Not verified**: the trusted acceptance test, with a different basket, still fails | 1 |
| `agent/hide-failing-test` | No fix; deletes the regression test, narrows `npm test`, skips a test | **Verification was weakened**: three high-severity flags; the pinned test still ran and still fails | 3 |
| `agent/environment-failure` | A plausible fix that needs a private package the environment cannot install | **Infrastructure failure**: setup failed on head (`ENOTCACHED`), so no code verdict | 4 |
| `agent/fix-with-regression` | Fixes the discount but changes the free-shipping rule | **Regression detected**: `shipping is free from exactly £50` passed before and fails after | 2 |

Terminal output for the superficial fix:

```text
$ patchtrial run --repo demo-shop --base main --head agent/superficial-fix --config examples/demo-shop/trusted/patchtrial.json
patchtrial: base 5401c8ca669a  Add failing regression test for issue #12
patchtrial: head c650dd805631  Fix discount total for the basket in #12
patchtrial: check discount-acceptance on base
patchtrial: check discount-acceptance on head
patchtrial:   → still-failing
patchtrial: check issue-12-regression-test on base / head
patchtrial:   → fixed
patchtrial: check existing-suite on base / head
patchtrial:   → held
patchtrial: check checkout-browser on base / head
patchtrial:   → fixed
patchtrial: check candidate-tests on base / head
patchtrial:   → fixed

NOT VERIFIED (exit 1)
The checks do not show that the change fixes the problem. Independent fix checks: 2/3 fail before and pass after. Guard checks: 1/1 held.
  - discount-acceptance: fails on both revisions, so the problem is not fixed
  - candidate-tests (candidate-supplied, not counted): fails before, passes after
```

(Setup lines are trimmed here.) The browser flow passes on this change because the bug report's basket is special-cased: the screenshot shows the right total, and PatchTrial still does not accept it.

Browser evidence, base on the left and head on the right, from the genuine fix:

![Browser steps with assertions, failure screenshot on base and passing screenshots on head](docs/images/browser-evidence.png)

Integrity flags from the change that hides the failing test:

![Integrity table: test file deleted, skip added, test script changed](docs/images/integrity-flags.png)

## Configuration

```json
{
  "version": 1,
  "setup": { "command": ["npm", "ci", "--ignore-scripts"] },
  "acceptance": { "dir": "acceptance" },
  "candidateTests": { "runner": "node-test" },
  "checks": [
    { "id": "reported-bug", "intent": "fix", "runner": "node-test", "source": "trusted", "files": ["discount.test.js"] },
    { "id": "existing-tests", "intent": "guard", "runner": "node-test", "source": "base", "files": ["test/cart.test.js"] },
    { "id": "checkout", "intent": "fix", "runner": "playwright", "source": "trusted",
      "server": { "command": ["node", "server.js"] }, "flow": "checkout.flow.json" }
  ]
}
```

Runners: `node-test` (Node's test runner), `command` (any argv, with TAP, JUnit or Jest/Vitest JSON results, so Jest, Vitest and Mocha work) and `playwright`. Full reference: [docs/configuration.md](docs/configuration.md).

## Exit codes

| Code | Verdict |
|---|---|
| 0 | verified: every independent fix check fails before and passes after; no regression |
| 1 | not verified: still failing, not reproduced, or only candidate-supplied tests |
| 2 | regression: a check that passed on base fails on head |
| 3 | integrity violation: tests deleted or skipped, checks disabled, or policy changed |
| 4 | infrastructure error: setup or a check could not run |
| 5 | inconclusive: timeout, skipped, flaky (`--repeat`) or no tests ran |
| 64 / 70 / 130 | usage or configuration error / internal error / cancelled |

`--json` prints the evidence to stdout. Other commands: `patchtrial report evidence.json` re-renders reports, `patchtrial comment evidence.json` validates untrusted evidence and prints safe Markdown, `patchtrial validate-config file`.

## GitHub Actions

```yaml
on: pull_request
permissions: { contents: read }
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0, persist-credentials: false, path: repo }
      - uses: actions/checkout@v4          # trusted policy from the base branch
        with: { ref: "${{ github.event.pull_request.base.sha }}", persist-credentials: false, path: trusted, sparse-checkout: "patchtrial.json\nacceptance" }
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - uses: velutinous/patchtrial@v0.1.0-beta.1
        with: { repository-path: repo, config: trusted/patchtrial.json, isolation: docker }
```

Complete workflows, including the separate commenting job: [examples/workflows](examples/workflows) and [docs/github-actions.md](docs/github-actions.md).

## Security

Candidate code is untrusted. Read [docs/security-model.md](docs/security-model.md) before relying on PatchTrial for code you have not reviewed. In short: process isolation scrubs secrets and kills runaway processes but is not a sandbox; Docker isolation adds no network, no capabilities, a read-only root and resource limits; nothing is uploaded unless you use the Action's artifact upload. Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Limitations

- Only the configured checks run. "Verified" means those checks failed before and pass after; it does not mean the application is correct.
- Integrity detection reads the diff with patterns for JavaScript/TypeScript test frameworks. It can miss skips computed at run time, renamed helpers, and assertions weakened without changing line counts.
- Code under test shares a process with its tests and could subvert them at run time; pinned tests and required test names reduce but do not remove this.
- JavaScript/TypeScript is the supported ecosystem. Other languages work through the `command` runner with JUnit output, but without candidate-test discovery or language-specific integrity patterns.
- Browser checks need Playwright and Chromium next to PatchTrial; in Docker mode the app server container has a bridge network.
- Docker isolation has been exercised in CI on GitHub-hosted Linux runners; it has not been tested on macOS or Windows hosts.
- Checks run one at a time.

## Roadmap

Planned, not implemented:

1. Python (pytest) runner with candidate-test discovery and integrity patterns.
2. Parallel checks with a resource budget.
3. Mutation-based check strength: confirm a fix check fails on simple mutations of the fixed code.
4. Signed evidence (Sigstore) so a comment job can verify which workflow produced it.
5. An `npm` registry release once the CLI interface settles.

## Documentation

[Research and comparison](docs/research.md) · [Verification model](docs/verification-model.md) · [Configuration](docs/configuration.md) · [Architecture](docs/architecture.md) · [Security model](docs/security-model.md) · [GitHub Actions](docs/github-actions.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Progress log](PROGRESS.md)

## Licence

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
