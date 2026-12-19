# Plan: link safety, real sizes, cleanup errors, more chat tools, analyzer features
Spec: docs/specs/2026-12-18-sizes-errors-ai-sessions.md, docs/specs/2026-12-18-disk-analyzer-features.md

Tasks 1 and 2 fix how deletion treats folder links. No installer is shared before both pass.

- [x] 1. Never follow a folder link of either form
  Why: a junction to `\\?\Volume{...}\` looks like a normal folder to `lstat`; only the parent's listing marks it as a link.
  Files: new `src/main/services/links.ts` (`isLink(path): Promise<boolean>`); `src/main/guided/` `inspect-tree.ts`, `remove-tree.ts`, `checks.ts` (`linkOnTheWay`), `providers/scan.ts` (`rowPaths`); `src/main/services/file-utils.ts` (`deleteDirectoryBestEffort`, the fallback the other cleaner pages use)
  Test: with made-up folders, a volume junction and a drive-letter junction, each as the item, a folder above it and a folder inside it -> scan adds nothing from the target, clean leaves the target whole; same for `safeDelete`'s fallback.
  Verify: `npx vitest run src/main/guided src/main/services` -> all pass
  Done: `npx vitest run src/main/guided src/main/services` -> 115 files, 1724 passed, 2 skipped. Also covered: the secure-delete option (`secureOverwrite`), found to follow the same junction.

- [x] 2. A folder swapped for a link during a delete cannot redirect it
  Files: `src/main/guided/remove-tree.ts`, `remove-tree.test.ts`
  How: before deleting a folder's files, open one of them and keep it open (Windows then refuses to rename that folder or any above it), confirm the folder's real path is unchanged, delete the open file last. Nothing is written, so a full drive still cleans.
  First step: a test that the open handle really blocks the rename. If it does not, stop and report.
  Test: a subfolder renamed and replaced by a junction at the moment its first file is deleted -> the junction's target is untouched; a folder whose first file cannot be opened still has its other files deleted.
  Left over: in a folder with no files of its own, a swap at the last instant could remove one empty folder elsewhere, never a file.
  Verify: `npx vitest run src/main/guided` -> all pass
  Done: `npx vitest run src/main/guided` -> 17 files, 175 passed. A file is held with no sharing (libuv exclusive open) so it cannot be moved away first.

- [x] 3. Real program sizes
  Files: `src/main/guided/providers/unused-programs.ts`, `drive-scan.ts`, `made-up-tree.ts`, `made-up-mode.ts`, `system.ts`, `src/shared/guided-types.ts` (`sizeEstimated?: boolean`), `GuidedCleanupPage.tsx`, `locales/en/guidedCleanup.json`
  How: measure the install folder, else the folder of `displayIcon`. Refused as a program's folder: drive root, Program Files, Common Files, Windows, `ProgramData\Package Cache`, profile and AppData roots, a folder two programs share or that holds another program. Then Windows' figure is kept and labelled "Windows estimate". Age is filtered first, then size measured, then the 1 GiB limit applied. The administrator step skips this list.
  Test: made-up programs of known byte sizes -> exact measured size; 2 GiB estimate with a 100-byte folder is not listed; each refused folder falls back to the estimate; no folder -> estimate and `sizeEstimated`.
  Verify: `npx vitest run src/main/guided/providers` -> all pass
  Done: `npx vitest run src/main/guided src/renderer/src/locales` -> 20 files, 249 passed. Also refused as a program folder: Downloads, Desktop, Documents and the other profile folders, so a program kept there is not credited with all of it.

- [x] 4. An error fails one item, not the run
  Files: `src/main/guided/cleanup.ts`, `elevated.ts`
  How: each row is caught on its own (`failed`, "could not delete"; an error while checking is `skipped`, "not checked"). Also covered: Recycle Bin query or empty, system facts, the administrator step, writing and removing its request file.
  Test: each of those throws -> a report comes back, that row shows it, the other rows are removed, history is recorded.
  Verify: `npx vitest run src/main/guided` -> all pass
  Done: `npx vitest run src/main/guided` -> 17 files, 213 passed. Errors turned into outcomes are also written to the app log.

- [x] 5. Chats from more AI tools
  Files: `src/main/guided/providers/ai-sessions.ts`, new `providers/editor-sessions.ts`, `locales/en/guidedCleanup.json`, `made-up-tree.ts`, `docs/guided-locations.md` (locations and sources)
  How: removable, "check first": VS Code and Insiders (`ai-vscode`), Cline, Roo Code, Kilo Code (`ai-cline`, `ai-roo`, `ai-kilo`), Continue (`ai-continue`, never its `sessions.json` index), Gemini CLI (`ai-gemini`), Windsurf (`ai-windsurf`). Information only (`risk: 'keep'`): the Cursor, Ollama app and opencode database files (`ai-cursor`, `ai-ollama`, `ai-opencode`).
  Test: a made-up chat per tool -> listed, not preselected, deleting one leaves the rest; changed within the hour -> kept; a cut-off or binary chat -> named by date; each database -> listed with its size and refused by clean.
  Verify: `npx vitest run src/main/guided` -> all pass
  Done: npx vitest run src/main/guided src/renderer/src/locales -> 20 files, 263 passed. Also reads CONTINUE_GLOBAL_DIR.

- [x] 6. Disk Analyzer measures everything and lists files
  Files: `src/main/ipc/disk-analyzer.ipc.ts`, `src/shared/channels.ts`, `types.ts`, `src/preload/index.ts`, `stores/disk-store.ts`, `DiskAnalyzerPage.tsx`, `locales/en`
  How: remove the four-level limit on file types; size is space used on disk, hard links once, links skipped. New `DISK_CHILDREN(path)` returns `{ items: DiskNode[], rest: { count, size } }` (500 biggest) for a folder of the last analysis. `analyzeDisk` and `getFileTypes` keep their shape for the command line.
  Test: a file 8 folders deep is in file types and listed when its folder is opened; two hard links count once; a compressed file counts its size on disk; a junction adds nothing; a path outside the analysis returns nothing.
  Verify: `npx vitest run src/main/ipc/disk-analyzer.ipc.test.ts src/renderer/src/stores` -> all pass
  Done: npx vitest run src/main/ipc/disk-analyzer src/renderer/src/stores -> 18 files, 192 passed; typecheck and lint exit 0 (lint: 0 errors). The real-folder tests are in ipc/disk-analyzer.sizes.test.ts. Locked system files such as pagefile.sys cannot be read and are not counted.

- [x] 7. Act on an item from the analyzer
  Files: `disk-analyzer.ipc.ts`, channels, preload, `DiskAnalyzerPage.tsx`, `locales/en`
  How: `DISK_OPEN(path)` shows it in File Explorer. `DISK_TRASH(path)` accepts only an item the analyzer listed, runs `checkItem`, and refuses on any failure or if it holds passwords, bookmarks or keys; after a confirmation it goes to the Recycle Bin, and the screen says space returns when the bin is emptied. `DISK_OPEN_STORAGE_SETTINGS` opens `ms-settings:storagesense`.
  First step: confirm in Electron's source for the installed version that `shell.trashItem` never deletes permanently. If it can, stop and report.
  Found 2026-12-19: it can. Electron 45.5.0 deletes a file bigger than the drive's Recycle Bin limit for good and reports success (tried with made-up sparse files). Unblocked the same day, approved: every move to the bin now goes through `services/recycle.ts`, which first refuses anything that might not end up there; the older screens use it too.
  Test: a plain made-up file is sent to the bin call; a document, a database, a password file, an unlisted path and a junction are refused with the reason; a failing bin call is reported and nothing is removed.
  Verify: `npx vitest run src/main/ipc` -> all pass
  Done: npx vitest run src/main/ipc -> 41 files, 1197 passed, 1 skipped

- [x] 8. Large Files filters
  Files: `stores/large-file-store.ts` (`visibleFiles(files, filter, now)`), new `large-file-store.test.ts`, `LargeFileFinderPage.tsx`, `locales/en`
  How: filter by name, type, and "not changed for over a year"; the screen says it filters the 500 largest.
  Test: each filter alone and together; "select all" and delete act only on rows that are shown.
  Verify: `npx vitest run src/renderer/src/stores` -> all pass
  Done: npx vitest run src/renderer/src/stores -> 17 files, 177 passed

- [x] 9. "Analyze with Tidy Drive" in Explorer
  Files: new `resources/installer.nsh`, `electron-builder.yml` (`nsis.include`), new `src/main/services/explorer-menu.ts` (`analyzeArgument(argv): string | null`), `src/main/index.ts`, `disk-analyzer.ipc.ts` (`DISK_ANALYZE_FOLDER(path): DiskNode`), channels, preload, `App.tsx`, `disk-store.ts`, `build-config.test.ts`
  How: the installer adds the entry for folders and drives and removes it on uninstall; it passes `--analyze=<folder>`. Works when the app is closed, open or in the tray. Installed version only, not the portable one.
  Test: a folder with spaces, `&` and non-English letters, and a drive root -> that path; a missing folder, a network path, a file or no flag -> null; the installer script writes and removes the same keys.
  Verify: `npx vitest run src/main` -> all pass
  Done: npx vitest run src/main src/renderer -> 240 files passed, 4191 passed, 3 skipped; typecheck clean. The installer script is checked by a test but has not been run.

- [x] 10. Acceptance
  Files: this plan (proof lines)
  Test: none: acceptance run.
  Verify: `npm run check` -> exit 0; `npm run package:win -- --publish never` -> exit 0; the app in made-up folder mode walked through each new screen; on this PC, scan only, program and analyzer sizes within 5% of an independent measurement. The Explorer entry needs the installer run, which changes this PC: only with a yes, otherwise reported as untried.
  Done: `npm run check` -> exit 0, 4335 passed, 3 skipped; `npm run package:win -- --publish never` (output `dist/verify`, the default folder was in use) -> exit 0; new screens walked through in the built app, Guided Cleanup in made-up folder mode -> passed; this PC, scan only: 8 program sizes within 0.35% of robocopy (script clock moved ahead so that they qualify), 2 analyzer folders within 0.50%. Untried: installer, Explorer entry, the real Explorer and Storage settings windows

## Review focus
- A short Windows path such as `ALFRED~1` under `%TEMP%` -> not taken for a link, cleanup works as before; tested in task 1.
- A file ticked, then hidden by a filter, then Delete -> only shown files are deleted; tested in task 8.
- An item too big for the Recycle Bin, or the bin turned off -> refused, never deleted for good; tested in task 7.
- A folder holding hundreds of thousands of files opened in the analyzer -> 500 biggest and one line for the rest, no freeze; tested in task 6.
- Right-click on a whole drive (`C:\`, where the quoted path arrives with a stray quote) -> analyzes that drive; tested in task 9.
