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

Every row still has to pass the pre-delete checks, whatever its source.
