# Contributing to Tidy Drive

Bug reports, feature requests, documentation and code are welcome.

## Getting started

You need Windows and Node.js. The version used for development is in `.nvmrc`.

```sh
git clone https://github.com/Bonasnelson/Disk-cleaner-app.git
cd Disk-cleaner-app
npx -y npm@11 ci    # npm 10 rejects the lock file
npm run dev
```

To contribute code, fork the repository first and clone your fork.

## Project structure

```
rules/         cleaner rules (JSON)
src/main/      Electron main process
src/preload/   bridge between the main process and the interface
src/renderer/  React interface
src/shared/    types and shared code
```

## Adding a cleaner rule

You can add an app's cache without writing TypeScript. See the [rules guide](rules/RULES.md) and the [rules catalog](rules/CATALOG.md).

```sh
npm run new-rule        # interactive generator
npm run preview-rule    # show what a rule would clean, without cleaning
npm run validate:rules  # check your changes
```

## Making changes

- Keep one feature or fix in each pull request.
- Open an issue first for anything large, so we can agree on the approach.
- Add or update tests when behaviour changes.
- Tests that delete files must use made-up folders in a temporary directory, never real user folders.
- Write commit subjects as instructions, for example "Add CSV import", and say why in the body.

## Before opening a pull request

Run `npm run check` (types, lint, rule validation and tests) and open the pull request against `master`. Do not count on automated checks to run for you.

## Reporting bugs and suggesting features

Use the [bug report](https://github.com/Bonasnelson/Disk-cleaner-app/issues/new?template=bug_report.md) or [feature request](https://github.com/Bonasnelson/Disk-cleaner-app/issues/new?template=feature_request.md) template. For a bug, include your Windows version, the Tidy Drive version and the steps to reproduce it.

Security problems are reported differently: see [SECURITY.md](SECURITY.md).
