# GitHub Actions

Two workflows, split by privilege:

1. **`PatchTrial`** (`examples/workflows/patchtrial.yml`) runs on `pull_request` with `permissions: contents: read`. It checks out the pull request (both commits, `persist-credentials: false`), checks out the trusted policy from the **base** commit into a separate folder, and runs the action with Docker isolation. Evidence is uploaded as the `patchtrial-evidence` artifact, and the Markdown summary goes to the job summary.
2. **`PatchTrial comment`** (`examples/workflows/patchtrial-comment.yml`) runs on `workflow_run` with `pull-requests: write`. It never checks out or runs pull request code. It downloads the evidence, checks it names the pull request's current head commit, validates and renders it with a pinned release of PatchTrial (`patchtrial comment`), and creates or updates one comment.

This is the pattern GitHub recommends for untrusted pull requests ([docs](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target), [Security Lab](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests)). Do not run PatchTrial under `pull_request_target`.

## Action inputs

| Input | Default | |
|---|---|---|
| `config` | empty: `patchtrial.json` from the base commit | Path to a trusted policy |
| `repository-path` | `.` | Checkout containing both commits (use `fetch-depth: 0`) |
| `base`, `head` | the pull request's base and head SHAs | |
| `isolation` | `docker` | `process` or `docker` |
| `repeat` | `1` | Runs per revision |
| `browser` | `false` | Install Playwright and Chromium for `playwright` checks |
| `out` | `patchtrial-out` | Evidence folder |
| `fail-on` | every verdict except `verified` | Comma-separated verdicts that fail the step, or `none` |
| `upload` | `true` | Upload the evidence folder as an artifact |

Outputs: `verdict`, `exit-code`, `evidence`.

Pin the action to a release tag or, better, a full commit SHA.
