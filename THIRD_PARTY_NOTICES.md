# Third-party notices

PatchTrial has **no runtime dependencies**. Its published package contains only its own code.

## Optional and development dependencies

| Package | Version | Licence | Used for |
|---|---|---|---|
| [playwright](https://github.com/microsoft/playwright) | 1.63.0 | Apache-2.0 | Browser checks (optional peer dependency) and the test suite. Not bundled. |
| [playwright-core](https://github.com/microsoft/playwright) | 1.63.0 | Apache-2.0 | Installed with playwright |

Playwright downloads browser builds (Chromium) under their own licences when you run `npx playwright install`. PatchTrial does not redistribute them.

## Used by the GitHub workflows and action (not redistributed)

`actions/checkout`, `actions/setup-node`, `actions/upload-artifact`, `actions/download-artifact` (MIT, GitHub) and the `node:22-bookworm-slim` Docker image (Node.js and Debian licences) are fetched by GitHub Actions or Docker at run time.
