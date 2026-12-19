# Plan: Tidy Drive

Spec: docs/specs/2026-12-17-tidy-drive.md

## Context
Non-technical Windows users need to free a full drive safely. Kudu 3.16.0 (MIT) already has the app shell, many cache rules, locked-file detection, cleanup receipts and a scheduler. It lacks most of the required scan list and pre-delete checks, runs the whole app as administrator, and depends on its vendor's cloud.

Decisions: import Kudu as one commit; start without administrator rights; YARA rule download off (the Malware Scanner keeps Defender and heuristic checks).

## Working rules
- One local commit after each task, under the owner's Git identity. **Nothing is pushed.**
- Logic is test first. Deletion tests use made-up folders in a temp directory only.
- The unchanged Kudu is built but never launched, because it contacts its cloud.
- Stop and ask if anything needs a system-wide install (for example C++ build tools).
- Windows paths and behavior are checked against current documentation, sources noted in `docs/guided-locations.md`.

## Phase 1: import and rebrand

- [x] 1. Import and baseline
  - Add `upstream` remote, take the files of tag `v3.16.0` without the upstream contributor instruction files. Merge both `.gitignore` files. Delete the workflows that publish or deploy. Commit as "Import Kudu 3.16.0".
  - Run `npm ci`, `npm run check`, and build the unchanged fork with `npm run package:win -- --publish never`.
  - Test: none (import). Verify: check result and built files recorded; any failure that already exists is listed.
  - Done: `npm run check` -> 228 files, 3980 passed, 3 skipped, 0 lint errors (153 warnings); `npm run package:win -- --publish never` -> installer, portable exe and portable zip in `dist/`. Install needs npm 11 (`npx npm@11 ci`). Publish and deploy workflows kept but their automatic triggers removed, because tests read them.
- [x] 2. Turn off cloud, updates and telemetry
  - `src/shared/features.ts` (new flags), `src/main/index.ts` (`initAutoUpdater`, `cloudAgent.start`), `daemon.ts`, `ipc/malware-scanner.ipc.ts` (rule download), `electron-builder.yml` (`publish`), `Sidebar.tsx` and `App.tsx` (hide Threat Monitor, Vulnerability Scanner, Breach Monitor, Diagnostics, Cloud).
  - Test: agent, updater and rule download make no request when off.
  - Verify: `npm run check`; run the app and confirm its processes open no connection to Kudu or update hosts.
  - Done: `npm run check` -> exit 0, 230 files, 3986 passed, 3 skipped, 0 lint errors. Built app on a fresh profile, watched 75 s (4 processes): no outside connections, no vendor names in the DNS cache. Hidden screens checked in the running app. The packaged build's update check is covered by a test only.
- [x] 3. Rebrand and drop always-administrator
  - `src/shared/brand.ts` (name in one place), `scripts/rebrand.mjs` (re-runnable replacement in locale text), new app ID, data folder, startup task name and placeholder icon. Internal names (`window.kudu`) stay, so later Kudu updates still merge.
  - `electron-builder.yml`: `asInvoker`, installer stays per-machine. Startup task no longer elevated. Admin tools use the existing `AdminBanner` / `relaunchWindowsAsAdmin`.
  - Update `build-config.test.ts`, which requires administrator today (the requirement changed).
  - Also: vendor links opened on click (help pages, releases, issues, sponsors, share links, systemd `Documentation=`), and the About text that offers update checks.
  - Test: no "Kudu" in user-visible text or build settings; licence and copyright kept.
  - Verify: `npm run check`; installer and portable build; every Part 2 screen opens in dark and light.
  - Done: `npm run check` -> exit 0, 230 files, 3977 passed, 3 skipped, 0 lint errors. `package:win` -> installer, portable exe and zip; `Tidy Drive.exe` is `asInvoker` and started without elevation; licence in `resources/`. 34 screens captured dark and light, no outside connections.
  - Changed from the plan: run-at-startup is a per-user Run entry, because an all-users logon task needs administrator rights to create. `startup-task-verify.test.ts` (17 tests of a copy of the removed task check) was deleted with it. `homepage` in `package.json` is a placeholder (`tidydrive.invalid`) until there is a real address.

## Phase 2: Guided Cleanup (new code in `src/main/guided/`)

- [x] 4. Safety checks (before anything can delete)
  - Protected locations, links, in use (process, service, driver, locked file), referenced (environment variables, shortcuts), unsaved work or database, passwords/bookmarks/keys.
  - Reuse `isDeletionRoot`, `findWindowsFileBlockers` (`cleaner-blockers.ts`), `shortcut-target.ts`, the user's exclusions.
  - A check that errors or times out fails. Database files are allowed only in locations defined as rebuildable caches (Continue index, Service Worker).
  - Test: one failing case per check, including a junction, a held file and a fake password file.
  - Verify: `npx vitest run src/main/guided` passes.
  - Done: `src/main/guided/` (`checks.ts`, `protected-paths.ts`, `inspect-tree.ts`, `system-facts.ts`); `queryFileBlockers` reports a failed lock lookup. Shortcuts are read in the same PowerShell pass, so `shortcut-target.ts` is not used. To keep the "never delete documents and photos" rule, a folder holding Office documents or camera photos is also refused. Without administrator rights the paths of elevated programs are not visible. `npm run check`: 4027 passed, 3 skipped, 0 lint errors.
- [x] 5. Scan: updates, developer downloads, caches, installer leftovers, Recycle Bin
  - `guided/providers/`; per-drive Recycle Bin added to `recycle-bin-cleaner.ts`. Reuse existing paths from `rules/win32/`.
  - Test: fixture tree gives the right items, sizes and risk; absent categories give nothing.
  - Verify: `npx vitest run src/main/guided`.
  - Done: `guided/providers/` (`locations.ts`, `scan.ts`), `shared/guided-types.ts`, sources in `docs/guided-locations.md` (several folders have no official source). Task 7 must not use `finalizeRecycleBinShell`, which still empties every drive. A read-only scan of this PC took 0.6 s and counted the Recycle Bin per drive correctly. `npm run check`: exit 0, 234 files, 4045 passed, 3 skipped, 0 lint errors.
- [x] 6. Scan: removed programs, AI sessions, runtimes, unused programs, warnings
  - Reuse `getInstalledProgramsFull`, `matchesInstalledProgram`, `collectAntivirusStatus`; add Store apps.
  - Name-only matches are "check first". Runtimes are not selectable. Programs only link to Windows uninstall. Warnings for licence-bypass tools and two antivirus products.
  - Test: synthetic program lists and session files.
  - Verify: `npx vitest run src/main/guided`.
  - Done: `scanDrive` in `guided/providers/drive-scan.ts`. Removed programs use the strict list `readInstalledPrograms`, so a partial inventory hides them. My thresholds: leftovers untouched 30 days; large programs 1 GiB and 180 days; a session changed in the last hour is "keep". Task 7 must check and delete each path in `also` too. Gemini and Cursor sessions are not covered. A read-only scan of this PC (C: 9 s, D: 4 s) led to two fixes: repeated antivirus names, and Windows and licensing folders listed as leftovers. `npm run check`: exit 0, 241 files, 4080 passed, 3 skipped, 0 lint errors.
- [x] 7. Delete, elevated step, dry run and report
  - Delete only reviewed IDs; re-run all checks immediately before; never follow links; never secure-overwrite (so not `safeDelete` as is). Record with cleanup receipts.
  - Elevated step: the app's own executable run once as administrator. It accepts only paths inside known admin locations and re-checks each one.
  - Locked file: name the app to close and offer retry.
  - Test: only picked items go; junction target survives; locked, changed or outside paths are refused; dry run deletes nothing.
  - Verify: `npx vitest run src/main/guided`.
  - Done: `guided/cleanup.ts`, `remove-tree.ts`, `elevated.ts`, `receipt.ts`, `system.ts`. The elevated copy takes row ids, never paths, and deletes only rows its own scan marks as administrator. Retry and naming the app on screen are part of task 8. The administrator step has not been tried through a real Windows prompt. A read-only run on this PC led to two fixes: paths too long for Windows to look up, and slow checks. `npm run check`: exit 0, 245 files, 4114 passed, 3 skipped, 0 lint errors.
- [x] 8. Guided Cleanup page
  - `ipc/guided-cleanup.ipc.ts`, `channels.ts`, preload, `GuidedCleanupPage.tsx`, store, first item under Clean up, steps Scan / Review / Clean, existing components. New text in English; other languages fall back to it.
  - A development-only setting points the scan at a made-up folder tree (ignored in packaged builds).
  - Test: nothing preselected; bulk selection skips password folders; each of those is confirmed separately.
  - Verify: run the whole flow on the made-up tree, dark and light.
  - Done: flow run in the app on `scripts/made-up-guided-tree.mjs` trees, dark and light: nothing preselected, password folder left until ticked, junction target kept, held file skipped then removed by retry. Two fixes found there: a trial run counted its rows as skipped, and it cleared the picks. `npm run check`: exit 0, 249 files, 4161 passed, 3 skipped, 0 lint errors.
- [x] 9. Scheduled scan
  - `scheduler.ts`: guided scan task, reclaimable-size limit, approved categories, notification. No elevation.
  - Test: deletes only approved "safe" items; nothing without approval.
  - Verify: `npx vitest run`.
  - Done: `npm run check` -> exit 0, all 249 test files passed; a schedule run on the made-up tree deleted 2 approved cache files and nothing else.
- [x] 10. Acceptance and Phase 3 proposal
  - `npm run check`, installer and portable build, each spec criterion checked. A scan-only run on this PC, sizes compared with an independent measurement (within 5%).
  - `docs/cloud-replacements.md`: costed options for each cloud feature. Nothing in it gets built without approval.
  - Done: `npm run check` -> exit 0, 249 files, 4190 passed, 3 skipped. `package:win` -> installer, portable exe and zip. Unpacked and portable builds each started on the development PC: no connection from the app; the only one was `winget.exe` (software-update reminder). Scan-only run: 142 rows, none selected; caches, installers, leftovers, AI sessions and runtimes within 0.1 MB of `robocopy /L`; the one unused-program row has no install folder to measure. 36 routes opened dark and light. The installer was not run.
  - Fixed in the end review: cancelling during checks threw; a folder that could not be renamed back aborted the run; the TRIM drive list timed out without administrator rights; the unused-program text claimed more than is known.

## Review focus
- A file is created or a folder swapped for a junction between review and delete: skipped (task 7).
- Standard user, or the admin prompt is declined: admin items reported as skipped, the rest done (task 7).
- Access denied while scanning or checking: size marked partial, item not deletable (tasks 4, 5).
- Portable or second-version programs look "removed": shown as "check first", never automatic (task 6).
- Very large folders (hundreds of thousands of files): progress shown, can be cancelled (tasks 5, 8).

## Verification at the end
`npm run check` (types, lint, rule validation, all tests), `npm run package:win -- --publish never`, the full flow on the made-up folder tree, and the read-only size comparison. Results quoted in the report. The installer on a clean Windows 11 test machine needs a test machine; without one the report will say it was only tried on the development PC.
