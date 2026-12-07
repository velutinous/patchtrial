# Security model

PatchTrial runs code from a change you have not reviewed yet, possibly written by an AI agent. Treat that code as untrusted. This page says what PatchTrial protects, how, and what it does not.

## Trust boundaries

| Trusted | Untrusted |
|---|---|
| The PatchTrial installation (and Playwright, loaded only from PatchTrial's own `node_modules`) | Everything in the head revision |
| The verification policy: `--config` from a separate checkout, or `patchtrial.json` read from the **base** commit | Anything the candidate's code prints, writes or serves |
| The acceptance folder next to that policy | Test files supplied by the change |
| The base revision's pinned test files | Evidence produced by an unprivileged CI job, when a privileged job reads it |

## What PatchTrial does

**Workspaces.** Each revision is exported with `git archive` into a new temporary directory. There is no `.git`, no hooks and nothing shared with your checkout, so candidate code cannot rewrite your repository or plant git hooks. Workspaces are deleted after the run (`--keep-workspaces` keeps them for debugging).

**Git.** Git runs with system and global config disabled, `core.hooksPath=/dev/null`, no external diff or textconv drivers, and revision names that cannot start with `-`.

**Environment.** Candidate processes get an environment built from scratch: `PATH`, a private `HOME` and `TMPDIR`, `CI=true`, `TZ=UTC`, `LANG=C.UTF-8`, and only the variables the policy lists in `env.pass` or `env.set`. Tokens, cloud credentials and everything else in your shell are not passed. Commands are argv arrays and are never run through a shell.

**Limits.** Every command has a timeout. On timeout or cancellation (Ctrl-C) the whole process group gets SIGTERM, then SIGKILL two seconds later, so background servers and watchers do not survive. Output is capped (`limits.maxOutputBytes`). On Linux, `prlimit` adds CPU-time and file-size limits and disables core dumps.

**Docker isolation** (`--isolation docker`, the default in the GitHub Action). Setup (dependency installation) runs with a network by default; checks run with `--network none`. Containers run as your user ID with `--cap-drop ALL`, `--security-opt no-new-privileges`, a read-only root filesystem, a private `/tmp`, and memory, swap, CPU and PID limits. Only the workspace is mounted.

**Policy cannot be edited by the change.** The configuration is never read from the head revision. Acceptance files are copied into a reserved path (`.patchtrial/acceptance/` by default) in both workspaces after anything the revisions put there is deleted. Pinned test files overwrite the candidate's copies, including symlinks. A change to `patchtrial.json`, the acceptance folder or the reserved path is reported as a high-severity integrity flag.

**Results files.** JUnit or JSON results are read only if they are regular files inside the workspace (symlinks are refused) and under 50 MB.

**Browser checks.** Flows are JSON from the trusted policy, not code, and may only visit paths on the app under test. Requests to any other origin are blocked and recorded, so the page cannot send data out and evidence stays local. Service workers are blocked.

**Reports.** Every value is escaped. The HTML report has a Content-Security-Policy of `default-src 'none'` with a per-report nonce for its one small script, embeds screenshots as `data:` URIs and makes no network requests. Artifact links must be plain relative paths. The Markdown report escapes HTML and Markdown syntax, keeps log excerpts in balanced code fences, breaks `@mentions` and `https://` autolinks so that a hostile test name cannot ping people or create links.

**Redaction.** Before anything is stored, logs, test messages, browser messages and integrity evidence pass through a redactor that removes GitHub, npm, Slack, Stripe, AWS, Google, OpenAI and Anthropic token formats, JWTs, private keys, bearer and basic credentials, credentials in URLs, `password=`-style assignments, and the values of any secret-looking variable in PatchTrial's own environment. Workspace, home and repository paths are replaced with labels.

**Evidence stays local.** PatchTrial never uploads anything. The GitHub Action uploads the evidence folder as a workflow artifact only because you used the action (set `upload: false` to stop that).

## GitHub Actions

- Run PatchTrial from a `pull_request` workflow with `permissions: contents: read` and `persist-credentials: false`. Never run candidate code under `pull_request_target` or `workflow_run` with a write token or secrets. See [GitHub's guidance](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target).
- Read the policy from the base branch in a separate checkout (`examples/workflows/patchtrial.yml` does this with a sparse checkout).
- To comment on pull requests, use a separate `workflow_run` workflow (`examples/workflows/patchtrial-comment.yml`). It downloads the evidence as data, checks that it names the pull request's current head commit, validates it with `patchtrial comment` from a pinned release (not from the pull request), and posts the escaped Markdown. It never checks out or runs pull request code.

## What remains possible

- **Process isolation is not a sandbox.** Candidate code runs as your user, can read files your user can read, and can use the network. Use Docker isolation, a disposable VM or a CI runner for code you do not trust.
- **Docker is not a perfect boundary.** Container escapes exist; the daemon itself is privileged. Keep Docker and the kernel up to date. During setup the container has network access, so a malicious `postinstall` could reach the internet unless you pass `--ignore-scripts` (the examples do) or set `docker.setupNetwork` to `none` with a pre-populated cache.
- **Browser checks in Docker mode** publish the server's port on `127.0.0.1` and give the server container a bridge network, so the server (not the page) could reach the network.
- **Code under test shares a process with the tests.** A candidate can, in principle, patch the assertion library or exit early with a forged result. Pinned tests, required test names and the exit-status cross-check make this harder but cannot rule it out. Review flagged changes.
- **Redaction is pattern-based.** An unusual secret format can slip through. The main protection is that secrets are never passed to candidate code.
- **Integrity detection is heuristic.** See [verification-model.md](verification-model.md#limits-of-integrity-detection).

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
