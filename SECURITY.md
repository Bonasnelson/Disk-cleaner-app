# Security Policy

## Supported versions

Tidy Drive has no published release yet. Fixes go to the `master` branch.

## Reporting a vulnerability

**Please do not describe the problem in a public issue.**

Report it privately through [GitHub Security Advisories](https://github.com/Bonasnelson/Disk-cleaner-app/security/advisories/new). If that page is not available to you, open an issue that says only that you have a security problem to report, and wait for a private way to send the details.

Please include:

- what the problem is
- the steps to reproduce it
- what someone could do with it
- a suggested fix, if you have one

## Scope

This policy covers the Tidy Drive application and its source code. Report problems in third-party packages to their maintainers.

## How the app behaves

- It deletes files, so a flaw that makes it delete the wrong thing counts as a security problem.
- It starts without administrator rights and asks only when an action needs them.
- The cloud account, telemetry and automatic updates of Kudu, the project it is based on, are switched off. Some tools, such as software and driver updates, still use the network.
- Builds are not code-signed.
