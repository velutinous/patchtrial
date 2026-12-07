# Configuration reference (`patchtrial.json`, version 1)

Keep this file where the change under test cannot edit it: commit it to your base branch (PatchTrial reads it from the **base** commit when `--config` is not given) or pass `--config` pointing at a separate trusted checkout. Editors can validate it against [`schema/config.schema.json`](../schema/config.schema.json).

```json
{
  "version": 1,
  "description": "Issue #12: SAVE10 only discounts the first line",
  "setup": { "command": ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], "timeoutMs": 600000 },
  "acceptance": { "dir": "acceptance", "mountAt": ".patchtrial/acceptance" },
  "candidateTests": { "runner": "node-test" },
  "checks": [
    { "id": "discount", "intent": "fix", "runner": "node-test", "source": "trusted", "files": ["discount.test.js"], "requiredTests": ["SAVE10 discounts every line"] },
    { "id": "unit", "intent": "guard", "runner": "command", "source": "base", "files": ["test/cart.test.js"],
      "command": ["npx", "vitest", "run", "--reporter=junit", "--outputFile=results.xml"], "results": { "format": "junit", "path": "results.xml" } },
    { "id": "checkout", "intent": "fix", "runner": "playwright", "source": "trusted",
      "server": { "command": ["node", "server.js"], "readyPath": "/" }, "flow": "checkout.flow.json" }
  ],
  "limits": { "timeoutMs": 120000, "maxOutputBytes": 1000000, "memoryMb": 2048, "cpuSeconds": 600 },
  "env": { "pass": ["NODE_OPTIONS"], "set": { "FEATURE_FLAG": "1" } },
  "isolation": "docker",
  "docker": { "image": "node:22-bookworm-slim", "setupNetwork": "bridge", "checkNetwork": "none" },
  "integrity": { "failOn": "high", "testGlobs": ["**/*.test.js"], "protectedGlobs": ["scripts/ci/**"] },
  "requireIndependent": true
}
```

## Top level

| Key | Default | Meaning |
|---|---|---|
| `version` | required | Must be `1` |
| `setup.command` | none | argv run once per revision before checks (dependency installation). Failure makes that revision's checks `infra` |
| `setup.timeoutMs` | `limits.setupTimeoutMs` (600000) | |
| `acceptance.dir` | none | Folder of trusted files next to the config (or in the base commit). Copied into every workspace at `mountAt` |
| `acceptance.mountAt` | `.patchtrial/acceptance` | Reserved path; anything a revision puts there is removed and flagged |
| `candidateTests` | off | `{ "runner": "node-test" }` runs test files the change adds or modifies as a `candidate-tests` check (reported, never decisive) |
| `limits` | see below | `timeoutMs` 120000, `setupTimeoutMs` 600000, `maxOutputBytes` 1000000 per stream, `memoryMb` 2048 (Docker), `cpuSeconds` 600 and `maxFileSizeMb` 256 (prlimit) |
| `env.pass` | `[]` | Names of variables copied from PatchTrial's environment. Everything else is dropped |
| `env.set` | `{}` | Fixed variables. Their values are recorded in the evidence, so do not put secrets here |
| `isolation` | `process` | `process` or `docker` (CLI `--isolation` overrides) |
| `docker` | | `image`, `setupNetwork` (`bridge`), `checkNetwork` (`none`), `pidsLimit` (512), `cpus` (2) |
| `integrity.failOn` | `high` | Which flag severities make the verdict `integrity-violation`: `high`, `medium` or `never` |
| `integrity.testGlobs` | common test patterns | Files treated as tests by integrity detection and candidate-test discovery |
| `integrity.protectedGlobs` | CI, runner configs, policy | Added to the built-in protected list |
| `requireIndependent` | `true` | Require at least one independent fix check for `verified` |

## Checks

| Key | Applies to | Meaning |
|---|---|---|
| `id` | all | `[a-z0-9._-]`, up to 64 characters |
| `intent` | all | `fix` (should fail before, pass after) or `guard` (should pass on both) |
| `runner` | all | `node-test`, `command` or `playwright` |
| `source` | all | Where `files` come from: `trusted` (acceptance folder), `base` (pinned from the base revision onto both), `head` (from the change, not independent) |
| `files` | all | Paths relative to the acceptance folder (`trusted`) or the repository (`base`, `head`) |
| `requiredTests` | node-test, command | Test names that must run; matched exactly or as the last part of `suite > test` |
| `timeoutMs`, `repeat` | all | Per-run time limit; number of runs per revision (1-20) for flakiness detection |
| `args` | node-test | Extra arguments for `node --test` |
| `command`, `results` | command | argv, and `results.format`: `tap` (stdout), `junit` or `jest-json` (with `results.path`), or `exit-code` |
| `server`, `flow`, `browser` | playwright | Server argv (receives `PORT` and `HOST`), readiness path and timeout; the flow file; `{ "trace": true, "video": false, "viewport": { "width": 1280, "height": 800 } }` |

TypeScript: use the `command` runner with your existing runner (Vitest, Jest with `ts-jest`, `tsx --test`) and a JUnit or JSON reporter. Node 22.18+ and 23.6+ also run `.ts` test files with `node --test` directly.

## Browser flows

```json
{
  "version": 1,
  "name": "checkout with SAVE10",
  "assertTimeoutMs": 5000,
  "failOn": { "consoleErrors": true, "pageErrors": true, "networkFailures": true },
  "ignoreConsole": ["favicon"],
  "ignoreNetwork": ["/analytics"],
  "steps": [
    { "goto": "/" },
    { "fill": { "selector": "#code", "value": "save10" } },
    { "click": "#apply" },
    { "expectText": { "selector": "#total", "equals": "£61.20" } },
    { "screenshot": "after discount" }
  ]
}
```

Actions: `goto` (a path on the app under test), `click`, `fill`, `press`, `select`, `check`, `wait` (up to 10 s). Assertions (retried until `assertTimeoutMs`): `expectText` (`equals`, `contains` or `matches`), `expectVisible`, `expectHidden`, `expectCount`, `expectUrl`. Evidence: `screenshot` (plus an automatic one on failure), a Playwright trace, and optional video. Each assertion, and "no console errors", "no uncaught page errors" and "no failed network requests" (when enabled), becomes a test result that is compared between revisions like a unit test.
