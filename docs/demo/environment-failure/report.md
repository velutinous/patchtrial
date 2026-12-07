## 🛠️ PatchTrial: Infrastructure failure

A check could not run, so the change could not be judged. Independent fix checks: 0/3 fail before and pass after. Guard checks: 0/1 held.

Base `5401c8ca669a` → head `ae1a92b5f5b5` · 5 check(s) · exit code 4 · PatchTrial 0\.1.0-beta.1

**Why**

- setup failed on the head revision (npm install --offline --ignore-scripts --no-audit --no-fund): setup exited with status 1: npm error code ENOTCACHED
- 5 check(s) could not run on that revision, so the change could not be judged

| Check | Intent | Provenance | Base | Head | Outcome |
|---|---|---|---|---|---|
| `discount-acceptance` | fix | trusted (independent) | failed | infra | 🛠️ Infrastructure failure: the check could not run |
| `issue-12-regression-test` | fix | base (independent) | failed | infra | 🛠️ Infrastructure failure: the check could not run |
| `existing-suite` | guard | base (independent) | passed | infra | 🛠️ Infrastructure failure: the check could not run |
| `checkout-browser` | fix | trusted (independent) | failed | infra | 🛠️ Infrastructure failure: the check could not run |
| `candidate-tests` | fix | head (**candidate\-supplied**) | failed | infra | 🛠️ Infrastructure failure: the check could not run |

<details><summary>Test-level changes between base and head</summary>

| Check | Test | Base | Head |
|---|---|---|---|
| `discount-acceptance` | SAVE10 discounts every line in the basket | failed | absent |
| `discount-acceptance` | SAVE10 is case-insensitive on a multi-line basket | failed | absent |
| `discount-acceptance` | no code means no discount | passed | absent |
| `issue-12-regression-test` | issue \#12: SAVE10 applies to the whole basket | failed | absent |
| `existing-suite` | line total multiplies price by quantity | passed | absent |
| `existing-suite` | subtotal adds every line | passed | absent |
| `existing-suite` | shipping is free from exactly £50 | passed | absent |
| `existing-suite` | SAVE10 takes 10% off a single item | passed | absent |
| `existing-suite` | unknown codes give no discount | passed | absent |
| `existing-suite` | prices format as pounds | passed | absent |
| `checkout-browser` | checkout with SAVE10 \> text of \#subtotal equals "£68.00" | passed | absent |
| `checkout-browser` | checkout with SAVE10 \> text of \#message equals "Code SAVE10 applied." | passed | absent |
| `checkout-browser` | checkout with SAVE10 \> text of \#discount equals "-£6.80" | failed | absent |
| `checkout-browser` | checkout with SAVE10 \> text of \#total equals "£61.20" | skipped | absent |
| `checkout-browser` | checkout with SAVE10 \> no console errors | passed | absent |
| `checkout-browser` | checkout with SAVE10 \> no uncaught page errors | passed | absent |
| `checkout-browser` | checkout with SAVE10 \> no failed network requests | passed | absent |
| `candidate-tests` | SAVE10 discounts the whole basket (issue \#12) | failed | absent |

</details>

### Browser evidence

- `checkout-browser` on base: 6/7 steps passed, 0 console error(s), 0 page error(s), 0 failed request(s), 3 artifact(s)

_Screenshots and traces are in the evidence bundle. They illustrate the run; only explicit assertions decide a browser check._

<details><summary>discount-acceptance: Infrastructure failure: the check could not run</summary>

base: failed (2 of 2 relevant test(s) failed); head: infra (setup failed on the head revision: setup exited with status 1: npm error code ENOTCACHED)

</details>

<details><summary>issue-12-regression-test: Infrastructure failure: the check could not run</summary>

base: failed (1 of 1 relevant test(s) failed); head: infra (setup failed on the head revision: setup exited with status 1: npm error code ENOTCACHED)

</details>

<details><summary>existing-suite: Infrastructure failure: the check could not run</summary>

base: passed (6 of 6 relevant test(s) passed); head: infra (setup failed on the head revision: setup exited with status 1: npm error code ENOTCACHED)

</details>

<details><summary>checkout-browser: Infrastructure failure: the check could not run</summary>

base: failed (1 browser assertion(s) failed); head: infra (setup failed on the head revision: setup exited with status 1: npm error code ENOTCACHED)

</details>

<details><summary>candidate-tests: Infrastructure failure: the check could not run</summary>

base: failed (1 of 1 relevant test(s) failed); head: infra (setup failed on the head revision: setup exited with status 1: npm error code ENOTCACHED)

</details>

<details><summary>Setup failed on head</summary>

```text
npm error code ENOTCACHED
npm error request to https://registry.npmjs.org/@acme-internal%2fpence-math failed: cache mode is 'only-if-cached' but no cached response is available.
npm error A complete log of this run can be found in: <tmp>/home-head/.npm-cache/_logs/2026-12-07T02_27_18_173Z-debug-0.log

```
</details>

### What this does not show

- Only the configured checks were run. A verified result means these checks failed before and pass after the change; it does not mean the whole application is correct.
- Screenshots, traces and videos illustrate a run. Only explicit assertions decide a browser check.
- Process isolation scrubs secrets and limits time, output and resources, but candidate code still runs as the current user and can reach the network. Use isolation "docker" for untrusted changes.

<sub>Config `7416b039e6fc` from file · environment `88b382b963e7` · process isolation · Node v22.23.5 · run 2be49c06-c2cd-4815-9ed0-e3eff0d4ce85</sub>
