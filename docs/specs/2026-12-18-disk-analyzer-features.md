# Disk analyzer features found in other tools
Goal: a non-technical user can see what fills the drive and act on it from one screen.
Non-goals: raw NTFS table scan, free-space wipe, third-party cleaner rules, memory boost, pop-up blocking, cloud or server scans.
Approach: extend the Disk Analyzer and Large Files pages; rejected: a new page, which would repeat them.
Files and interfaces: `ipc/disk-analyzer.ipc.ts`, `DiskAnalyzerPage.tsx`, `ipc/large-file-finder.ipc.ts`, `LargeFileFinderPage.tsx`, channels, preload, locales, a new Explorer menu service.
Risks: deleting from the analyzer widens what can be deleted: Recycle Bin only, one chosen item, same safety checks; needs the link fix first.
Assumptions (my call): which features are in and out.
Acceptance criteria:
- [ ] Made-up file 8 folders deep -> counted in file types; its folder can be opened and lists it.
- [ ] Sizes are space used on disk; a file with two hard links counts once.
- [ ] Item in the analyzer -> open in File Explorer, or move to Recycle Bin; a protected item is refused.
- [ ] Large Files -> filter by name, type, and "not changed for over a year".
- [ ] Right-click a folder in Explorer -> "Analyze with Tidy Drive" opens it; removed on uninstall.
- [ ] Storage Sense button -> opens the Windows storage settings.
