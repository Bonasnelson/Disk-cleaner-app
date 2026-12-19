# Tidy Drive

A disk cleaner for Windows, made for people who are not technical. It finds what is filling a drive, explains each item, checks that it is safe to remove, and deletes only what you pick.

Tidy Drive is based on [Kudu](https://github.com/adventdevinc/kudu) 3.16.0 by Advent Development Inc. It is a separate project, not affiliated with or endorsed by them.

## Guided Cleanup

Scan a drive, review what was found, then clean. Scanning only reads, and nothing is selected for you.

It looks for:

- downloaded updates, installer leftovers and caches
- developer downloads, and Python, Java and Node installations (shown for information only)
- folders left behind by programs you removed, and programs you have not used
- saved chats and sessions from coding assistants
- the Recycle Bin

Each item is marked safe, check first or keep, with what happens if you delete it.

Before anything is deleted:

- Items are checked again. One that is in use, referenced by something else, holding unsaved work, documents or photos, or that cannot be checked, is left alone with the reason.
- Folders holding passwords, bookmarks or keys are confirmed one by one.
- A dry run shows what would be removed without removing it.

**Deleting in Guided Cleanup is permanent.** It does not go through the Recycle Bin.

## Other tools

Also included, most of them from Kudu: a cache cleaner, a disk analyzer, large and duplicate file finders, storage history, scheduled care, startup, registry and network tools, an uninstaller, software and driver updates, privacy settings, a malware scanner and performance monitoring.

The app starts without administrator rights and asks only when an action needs them.

Kudu's cloud account, telemetry and automatic updates are switched off.

## Status

- There is no published release. Build it from source.
- The installer has not yet been tried on a clean Windows PC.
- Windows is the only platform built and tried. Kudu's macOS and Linux code is still here but untested.
- Guided Cleanup is in English. Other parts of the app keep Kudu's translations.

## Build from source

You need Windows and Node.js 22 or later.

```sh
npx -y npm@11 ci                          # install (npm 10 rejects the lock file)
npm run dev                               # run
npm run check                             # types, lint, rule validation and tests
npm run package:win -- --publish never    # installer and portable build in dist/
```

## Disclaimer

Tidy Drive removes files from your computer. Review items before removing them and keep backups of anything you cannot lose. The software is provided "as is", without warranty.

## Licence

[MIT](LICENSE). Copyright (c) 2026 Advent Development Inc for the original Kudu code.
