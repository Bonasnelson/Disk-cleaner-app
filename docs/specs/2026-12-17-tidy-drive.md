# Tidy Drive
Goal: A Windows app for non-technical users that finds what fills a drive, explains it, checks it is safe, deletes only what they pick and reports the result.
Non-goals: Replacing Kudu's paid cloud features (costed proposal first); new macOS or Linux features; publishing, code signing or an update feed.
Approach: Import Kudu 3.16.0 as one commit (without its contributor instruction files), rebrand, turn off all vendor cloud calls including the malware rule download, then add Guided Cleanup as its own module that reuses Kudu's helpers. Not chosen: extending System Cleaner rules, which delete file by file and have no place for per-folder checks, risk levels or an elevated step.
Files and interfaces: new `src/main/guided/` (scan providers, checks, delete, elevated helper), `ipc/guided-cleanup.ipc.ts`, `GuidedCleanupPage.tsx`; changed `channels.ts`, `types.ts`, `Sidebar.tsx`, `scheduler.ts`, `recycle-bin-cleaner.ts`, `electron-builder.yml`, locales. Item: id, path, category, size, lastChanged, what, consequence, risk (safe / check first / keep), needsAdmin.
Risks: Permanent loss of wanted data. Contained by: a check that cannot run counts as failed; checks run again just before deletion; only IDs from the reviewed scan; links never followed; the elevated step re-checks every path itself; tests on made-up folders only; dry run.
Assumptions (my call): the app starts without administrator rights; deletion is permanent with no secure overwrite; a removed-program folder matched by name only is "check first"; app ID `com.tidydrive.app` with a new placeholder icon; real folders on this PC are only ever scanned, never used for deletion tests.
Acceptance criteria:
- [ ] Rebranded build: existing tests pass, installer and portable build run on Windows 11, no Kudu name or logo in the app, MIT notice kept, no update, cloud or telemetry calls. (Open: the installer has not been run. The rest is checked.)
- [ ] Scan: every category present is listed with size within 5% of actual, and nothing is selected. (Open: program sizes are the figures Windows records and could not be measured. The rest is checked.)
- [x] Delete: only picked items go and a junction's target survives; an item that is in use, referenced, holds a link, unsaved work or database data, or cannot be checked, is skipped with the reason.
- [x] A folder that changes or becomes a link between review and delete is skipped.
- [x] A folder with passwords, bookmarks or keys is left out of bulk selection and confirmed on its own, naming what would be lost.
- [x] A scheduled run deletes only approved categories, and never "check first" or "keep" items.
- [x] Every Part 2 screen opens in dark and light themes, except the hidden cloud ones.
