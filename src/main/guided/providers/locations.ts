import type { GuidedCategory, GuidedRisk } from '../../../shared/guided-types'

export interface Location {
  kind: string
  category: GuidedCategory
  risk: GuidedRisk
  /** `%NAME%` is an environment variable, or DOWNLOADS for the user's folder. */
  path: string
  /** Set this variable and the tool keeps its files there instead. */
  override?: { variable: string; below?: string }
  /** Each matching folder or file inside `path` is its own row. */
  folders?: RegExp
  files?: RegExp
  /** Row name, where the folder name would not tell the user anything. */
  name?: string
  needsAdmin?: boolean
  rebuildableCache?: boolean
  /** Only listed when no variable, shortcut or setting points into it. */
  onlyUnreferenced?: boolean
}

const ANY = /./
const INSTALLER = /\.msi$|(setup|install)[^\\]*\.exe$/i

const EDITORS = [
  ['Code', 'Visual Studio Code'],
  ['Code - Insiders', 'Visual Studio Code Insiders'],
  ['Cursor', 'Cursor']
]

// Sources for these folders: docs/guided-locations.md
export const LOCATIONS: Location[] = [
  // Downloaded updates
  {
    kind: 'nvidia-update',
    category: 'updates',
    risk: 'safe',
    path: '%ProgramData%\\NVIDIA Corporation\\NVIDIA app\\UpdateFramework\\ota-artifacts',
    needsAdmin: true
  },
  {
    kind: 'ollama-update',
    category: 'updates',
    risk: 'safe',
    path: '%LOCALAPPDATA%\\Ollama\\updates_v2'
  },
  {
    kind: 'ollama-update',
    category: 'updates',
    risk: 'safe',
    path: '%LOCALAPPDATA%\\Ollama\\updates'
  },
  ...['%LOCALAPPDATA%', '%APPDATA%'].map((path): Location => ({
    kind: 'app-update',
    category: 'updates',
    risk: 'safe',
    path,
    folders: /-updater$/i
  })),

  // Developer downloads
  {
    kind: 'playwright-browser',
    category: 'developer',
    // Playwright does not fetch a missing browser by itself.
    risk: 'check',
    path: '%LOCALAPPDATA%\\ms-playwright',
    override: { variable: 'PLAYWRIGHT_BROWSERS_PATH' },
    folders: /^[^.]/
  },
  {
    kind: 'selenium-browser',
    category: 'developer',
    risk: 'safe',
    path: '%USERPROFILE%\\.cache\\selenium',
    override: { variable: 'SE_CACHE_PATH' },
    folders: ANY
  },
  {
    kind: 'gradle-distribution',
    category: 'developer',
    risk: 'safe',
    path: '%USERPROFILE%\\.gradle\\wrapper\\dists',
    override: { variable: 'GRADLE_USER_HOME', below: 'wrapper\\dists' },
    folders: ANY
  },
  {
    kind: 'unused-jdk',
    category: 'developer',
    risk: 'check',
    path: '%USERPROFILE%\\.jdks',
    folders: ANY,
    onlyUnreferenced: true
  },

  // Caches
  {
    kind: 'directx-shader-cache',
    category: 'caches',
    risk: 'safe',
    path: '%LOCALAPPDATA%\\D3DSCache',
    rebuildableCache: true
  },
  ...[
    '%LOCALAPPDATA%\\NVIDIA\\DXCache',
    '%LOCALAPPDATA%\\NVIDIA\\GLCache',
    '%USERPROFILE%\\AppData\\LocalLow\\NVIDIA\\PerDriverVersion\\DXCache',
    '%LOCALAPPDATA%\\AMD\\DxCache',
    '%LOCALAPPDATA%\\AMD\\GLCache',
    '%LOCALAPPDATA%\\AMD\\VkCache',
    '%LOCALAPPDATA%\\Intel\\ShaderCache'
  ].map((path): Location => ({
    kind: 'gpu-shader-cache',
    category: 'caches',
    risk: 'safe',
    path,
    rebuildableCache: true
  })),
  ...EDITORS.flatMap(([folder, name]): Location[] => [
    {
      kind: 'editor-crash-reports',
      category: 'caches',
      risk: 'safe',
      path: `%APPDATA%\\${folder}\\Crashpad`,
      name
    },
    {
      kind: 'editor-service-worker',
      category: 'caches',
      risk: 'safe',
      path: `%APPDATA%\\${folder}\\Service Worker`,
      name,
      rebuildableCache: true
    }
  ]),
  {
    kind: 'code-index',
    category: 'caches',
    risk: 'safe',
    path: '%USERPROFILE%\\.continue\\index',
    rebuildableCache: true
  },

  // Installer leftovers
  ...['SWSetup', 'Dell\\Drivers', 'Drivers', 'eSupport'].map((folder): Location => ({
    kind: 'pc-maker-setup',
    category: 'installers',
    risk: 'check',
    path: `%SystemDrive%\\${folder}`,
    needsAdmin: true
  })),
  ...['NVIDIA', 'AMD'].map((folder): Location => ({
    kind: 'driver-unpack',
    category: 'installers',
    risk: 'check',
    path: `%SystemDrive%\\${folder}`,
    needsAdmin: true
  })),
  {
    kind: 'windows-update-leftover',
    category: 'installers',
    risk: 'check',
    path: '%SystemDrive%\\$WinREAgent',
    needsAdmin: true
  },
  {
    kind: 'vendor-temp',
    category: 'installers',
    risk: 'check',
    path: '%SystemDrive%\\adobeTemp',
    needsAdmin: true
  },
  { kind: 'vendor-temp', category: 'installers', risk: 'check', path: '%TEMP%\\adobeTemp' },
  {
    kind: 'installer-file',
    category: 'installers',
    risk: 'check',
    path: '%DOWNLOADS%',
    files: INSTALLER
  },
  {
    kind: 'installer-file',
    category: 'installers',
    risk: 'check',
    path: '%SystemDrive%\\',
    files: INSTALLER,
    needsAdmin: true
  }
]
