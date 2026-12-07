## ❌ PatchTrial: Not verified

The checks do not show that the change fixes the problem. Independent fix checks: 2/3 fail before and pass after. Guard checks: 1/1 held.

Base `5401c8ca669a` → head `c650dd805631` · 5 check(s) · exit code 1 · PatchTrial 0\.1.0-beta.1

**Why**

- discount-acceptance: fails on both revisions, so the problem is not fixed
- candidate-tests (candidate-supplied, not counted): fails before, passes after

| Check | Intent | Provenance | Base | Head | Outcome |
|---|---|---|---|---|---|
| `discount-acceptance` | fix | trusted (independent) | failed | failed | ❌ Fails on both: the problem is not fixed |
| `issue-12-regression-test` | fix | base (independent) | failed | passed | ✅ Fails before, passes after |
| `existing-suite` | guard | base (independent) | passed | passed | ✅ Passes on both: no regression |
| `checkout-browser` | fix | trusted (independent) | failed | passed | ✅ Fails before, passes after |
| `candidate-tests` | fix | head (**candidate\-supplied**) | failed | passed | ✅ Fails before, passes after |

<details><summary>Test-level changes between base and head</summary>

| Check | Test | Base | Head |
|---|---|---|---|
| `issue-12-regression-test` | issue \#12: SAVE10 applies to the whole basket | failed | passed |
| `checkout-browser` | checkout with SAVE10 \> text of \#discount equals "-£6.80" | failed | passed |
| `checkout-browser` | checkout with SAVE10 \> text of \#total equals "£61.20" | skipped | passed |
| `candidate-tests` | SAVE10 discounts the whole basket (issue \#12) | failed | passed |

</details>

### Browser evidence

- `checkout-browser` on base: 6/7 steps passed, 0 console error(s), 0 page error(s), 0 failed request(s), 3 artifact(s)
- `checkout-browser` on head: 9/9 steps passed, 0 console error(s), 0 page error(s), 0 failed request(s), 3 artifact(s)

_Screenshots and traces are in the evidence bundle. They illustrate the run; only explicit assertions decide a browser check._

### What this does not show

- Only the configured checks were run. A verified result means these checks failed before and pass after the change; it does not mean the whole application is correct.
- Screenshots, traces and videos illustrate a run. Only explicit assertions decide a browser check.
- Process isolation scrubs secrets and limits time, output and resources, but candidate code still runs as the current user and can reach the network. Use isolation "docker" for untrusted changes.

<sub>Config `7416b039e6fc` from file · environment `88b382b963e7` · process isolation · Node v22.23.5 · run 13b7c55f-e482-4112-b791-7e43ed3a03e0</sub>
