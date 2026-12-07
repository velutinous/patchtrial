# Security policy

PatchTrial executes untrusted code by design, so its isolation and its handling of evidence are security-relevant. The threat model is in [docs/security-model.md](docs/security-model.md).

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x beta | Yes |

## Reporting a vulnerability

Please report privately through GitHub's **Report a vulnerability** button on the [Security tab](https://github.com/velutinous/patchtrial/security/advisories/new). Do not open a public issue for a vulnerability.

Include the PatchTrial version, the isolation mode, a minimal repository or configuration that reproduces the problem, and what an attacker gains. You should get an acknowledgement within a week.

In scope: escaping the documented isolation, secrets reaching candidate code or evidence, report content that executes script or creates live links, a candidate change influencing its own verdict without an integrity flag, and the GitHub workflows' privilege separation.

Out of scope: what the documented limitations already describe (for example network access under process isolation).
