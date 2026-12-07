# Contributing

Thanks for helping. PatchTrial is a beta; issues and pull requests are welcome.

## Set up

```sh
git clone https://github.com/velutinous/patchtrial && cd patchtrial
npm ci
npx playwright install chromium     # for the browser tests and demo
npm test
```

`npm test` runs every test in `test/`. The Docker isolation test runs only where a Docker daemon is reachable; CI sets `PATCHTRIAL_REQUIRE_DOCKER=1` on Linux so it cannot be skipped there. `npm run demo -- --out demo-out` runs all demo scenarios and fails if any verdict changes.

## Ground rules

- **No runtime dependencies.** PatchTrial guards against untrusted changes; its own supply chain stays small. Discuss any exception in an issue first.
- **Every behaviour change needs a test**, ideally an integration test against a real git repository (`test/helpers.js` builds one in a few lines).
- **Never weaken a test or the integrity rules to make something pass.** If a rule is wrong, change it with a test that shows why.
- **Escape everything** that reaches a report, and add hostile cases to `test/hostile-content.test.js` for new report fields.
- **Keep claims honest.** Documentation separates what is implemented and tested from what is planned. Do not add benchmark numbers without a reproducible script.

## Adding a runner

Implement `{ name, describe(check), run(check, ctx) }` (see [docs/architecture.md](docs/architecture.md#runner-interface)), register it in `src/runners/index.js`, add its options to `src/config.js` and `schema/config.schema.json`, and add parser fixtures under `test/fixtures/`.

## Pull requests

Keep them focused, describe the user-visible change, and update `CHANGELOG.md`. CI must pass.
