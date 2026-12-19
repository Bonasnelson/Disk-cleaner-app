# Measured program sizes, cleanup errors, more AI chat tools
Goal: users see real program sizes, always get a cleanup report, and can review chats from more AI tools.
Non-goals: no cloud features; no editing other apps' databases or chat indexes; unknown tools are not guessed.
Approach: (0) a folder link of any form is never followed, also one swapped in during a delete; (1) measure the install folder, else the program icon's folder, never a shared or Windows folder; (2) an error fails that item only; (3) a fixed list of known chat locations (rejected: searching for any "sessions" folder, which could offer data we do not understand).
Files and interfaces: in `src/main/guided/`: `inspect-tree.ts`, `remove-tree.ts`, `providers/unused-programs.ts`, `cleanup.ts`, `elevated.ts`, `providers/ai-sessions.ts` (new kinds), `shared/guided-types.ts`, `guidedCleanup.json`.
Risks: an icon folder can be only part of a program; a tool's list may still name a deleted chat; formats can change, so an unreadable chat is shown by date only.
Assumptions (my call): item 0 comes from a security check, not your request; a program with no usable folder keeps Windows' figure, labelled "Windows estimate"; Cursor, Ollama app and opencode keep all chats in one database, so they are listed for information only.
Acceptance criteria:
- [ ] Both forms of folder link to a made-up folder -> scan and clean leave the target untouched.
- [ ] A made-up subfolder swapped for a link while it is being deleted -> nothing outside the reviewed folder is deleted.
- [ ] Program with a folder -> size within 5% of an independent measurement, and the 1 GiB limit uses that size.
- [ ] Recycle Bin, request file or one item throws -> the report appears, that item shows as failed, the others are done, history is saved.
- [ ] Made-up chats of VS Code, Cline/Roo/Kilo, Continue, Gemini CLI, Windsurf -> listed, never preselected, only the picked one is deleted.
- [ ] Cursor, Ollama app, opencode database -> shown with its size, cannot be selected.
