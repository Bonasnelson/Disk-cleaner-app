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
| Installed Python | PEP 514 registry keys | [PEP 514](https://peps.python.org/pep-0514/) | official |
| Installed Java | `JAVA_HOME`, install folders, `~\.jdks`, vendor folders in Program Files; version from the `release` file | common practice | unconfirmed |
| Installed Node.js | `Program Files\nodejs`, nvm, fnm, Volta folders | common practice | unconfirmed |

AI session sources are those of the sessions listed here; Gemini and Cursor sessions are not covered.
Runtimes are information only. Projects "using" one are the folders VS Code and Cursor have opened.

Every row still has to pass the pre-delete checks, whatever its source.
