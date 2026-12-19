# Where Guided Cleanup looks

Checked on 2026-12-17. The folders are listed in `src/main/guided/providers/locations.ts`.
"Official" is the vendor's documentation, "upstream" a rule that already ships in `rules/win32/`, and "unconfirmed" means no official source was found.

| What | Folder | Source | Status |
|---|---|---|---|
| Playwright browsers | `%LOCALAPPDATA%\ms-playwright`, `PLAYWRIGHT_BROWSERS_PATH` | [Playwright: browsers](https://playwright.dev/python/docs/browsers) | official |
| Selenium browsers | `~\.cache\selenium`, `SE_CACHE_PATH` | [Selenium Manager](https://selenium.dev/documentation/selenium_manager) | official |
| Gradle distributions | `~\.gradle\wrapper\dists`, `GRADLE_USER_HOME` | [Gradle Wrapper](https://docs.gradle.org/current/userguide/gradle_wrapper.html) | official |
| IDE-downloaded JDKs | `~\.jdks` | [JetBrains: SDKs](https://www.jetbrains.com/help/idea/sdk.html) describes the download, not the folder | unconfirmed |
| Ollama updates | `%LOCALAPPDATA%\Ollama\updates_v2`, `updates` | [Ollama on Windows](https://docs.ollama.com/windows) puts downloaded updates under `%LOCALAPPDATA%\Ollama`; subfolder names come from the brief | partly official |
| NVIDIA app updates | `%ProgramData%\NVIDIA Corporation\NVIDIA app\UpdateFramework\ota-artifacts` | [third-party article](https://mundobytes.com/en/carpeta-ota-artifacts-de-nvidia-ocupa-mucho-espacio) | unconfirmed |
| App updater caches | `*-updater` in `%LOCALAPPDATA%`, `%APPDATA%` | `electron-updater-artifacts` rule | upstream |
| DirectX and GPU shader caches | `D3DSCache`, NVIDIA, AMD, Intel | `system.json`, `gpu-cache.json` | upstream |
| Game shader caches | `steamapps\shadercache\<id>` | `steam-shader-cache.ts` | upstream |
| Editor crash reports and service workers | `%APPDATA%\<editor>\Crashpad`, `Service Worker` | brief | unconfirmed |
| Continue code index | `~\.continue\index` | [Continue: codebase](https://docs.continue.dev/customize/deep-dives/codebase) | official |
| Windows update leftover | `C:\$WinREAgent` | no Microsoft page found; third-party articles say it is safe once no update is pending | unconfirmed, rated "check first" |
| HP setup folder | `C:\SWSetup` | [HP community](https://h30434.www3.hp.com/t5/Notebook-Software-and-How-To-Questions/SWsetup-folder/m-p/7727260): removable, but HP recovery tools may need it | unconfirmed, rated "check first" |
| Other maker and driver folders | `C:\Dell\Drivers`, `C:\Drivers`, `C:\eSupport`, `C:\NVIDIA`, `C:\AMD`, `adobeTemp` | brief and common practice | unconfirmed, rated "check first" |
| Claude Code sessions | `~\.claude\projects\<project>\<id>.jsonl` and the `<id>` folder, `%TEMP%\claude\<project>\<id>`; `CLAUDE_CONFIG_DIR` | [Claude Code: the .claude directory](https://code.claude.com/docs/en/claude-directory) | official; temp folders from looking at one PC |
| Codex sessions | `~\.codex\sessions\YYYY\MM\DD\rollout-*.jsonl`, `archived_sessions`; `CODEX_HOME` | [third-party crate](https://docs.rs/crate/toolpath-codex), [openai/codex#2288](https://github.com/openai/codex/issues/2288) | unconfirmed |
| Copilot CLI sessions | `~\.copilot\session-state\<id>`; `COPILOT_HOME` | [Copilot CLI: config directory](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference) | official |
| VS Code chat | `%APPDATA%\Code` and `Code - Insiders`: `User\workspaceStorage\<id>\chatSessions`, `User\globalStorage\emptyWindowChatSessions` | [VS Code: chat sessions](https://code.visualstudio.com/docs/chat/chat-sessions) does not give the folders; they come from third-party tools | unconfirmed, rated "check first" |
| Cline tasks | `%APPDATA%\<editor>\User\globalStorage\saoudrizwan.claude-dev\tasks\<id>` | [Cline: task history](https://docs.cline.bot/troubleshooting/task-history-recovery) | official |
| Roo Code and Kilo Code tasks | the same under `rooveterinaryinc.roo-cline`, `kilocode.kilo-code` | [third-party reader](https://glama.ai/mcp/servers/@vltansky/cursor-conversations-mcp/blob/e15492520e0e7518a8cac8a884453ce2528d9b4e/src/database/cline-reader.ts) | unconfirmed |
| Continue chats | `~\.continue\sessions\<id>.json`, not the `sessions.json` index; `CONTINUE_GLOBAL_DIR` | [Continue source: paths.ts](https://github.com/continuedev/continue/blob/main/core/util/paths.ts) | official |
| Gemini CLI chats | `~\.gemini\tmp\<project>\chats` | [Gemini CLI: session management](https://geminicli.com/docs/cli/session-management/) | official |
| Windsurf conversations | `~\.codeium\windsurf\cascade\*.pb` | [Windsurf troubleshooting](https://docs.windsurf.com/troubleshooting/) | official, contents unreadable |
| Cursor chat database | `%APPDATA%\Cursor\User\globalStorage\state.vscdb` | Cursor forum reports, for example [this one](https://forum.cursor.com/t/chat-history-folder/7653) | unconfirmed, information only |
| Ollama app chat database | `%LOCALAPPDATA%\Ollama\db.sqlite` | [Ollama source: app_state.go](https://github.com/ollama/ollama/blob/main/internal/onboarding/app_state.go) | official, information only |
| opencode database | `~\.local\share\opencode\opencode.db` | [opencode: troubleshooting](https://opencode.ai/docs/troubleshooting) gives the folder | partly official, information only |
| Installed Python | PEP 514 registry keys | [PEP 514](https://peps.python.org/pep-0514/) | official |
| Installed Java | `JAVA_HOME`, install folders, `~\.jdks`, vendor folders in Program Files; version from the `release` file | common practice | unconfirmed |
| Installed Node.js | `Program Files\nodejs`, nvm, fnm, Volta folders | common practice | unconfirmed |

AI chats are those of the tools listed here; tools not listed are not guessed. Cursor, the Ollama app and opencode keep every chat in one database, so only its size is shown.
Runtimes are information only. Projects "using" one are the folders VS Code and Cursor have opened.

Every row still has to pass the pre-delete checks, whatever its source.
