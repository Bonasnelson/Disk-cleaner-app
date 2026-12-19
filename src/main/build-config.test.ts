import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'
import { load } from 'js-yaml'

// Guards the packaging invariants that only show up once a user runs the
// installer — nothing in the app's own code paths can catch a regression here.
// See https://github.com/AdventDevInc/kudu/issues/264.

const CONFIG_PATH = path.resolve(__dirname, '..', '..', 'electron-builder.yml')
const CONFIG = readFileSync(CONFIG_PATH, 'utf-8')

// These small helpers preserve the existing flat packaging-option checks.

/** Lines belonging to a top-level `key:` block, up to the next unindented line. */
function block(key: string): string[] {
  const lines = CONFIG.split(/\r?\n/)
  const start = lines.indexOf(`${key}:`)
  if (start === -1) throw new Error(`electron-builder.yml has no top-level "${key}:" block`)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.trim() !== '' && !line.startsWith(' '))
  return end === -1 ? rest : rest.slice(0, end)
}

/** Value of a direct `  key: value` child of a top-level block. */
function option(key: string, name: string): string | undefined {
  const line = block(key).find((l) => l.startsWith(`  ${name}:`))
  return line?.slice(line.indexOf(':') + 1).trim()
}

describe('electron-builder.yml', () => {
  it('starts without administrator rights', () => {
    // Elevation is asked for only when the user picks a tool or step that needs it.
    expect(option('win', 'requestedExecutionLevel')).toBe('asInvoker')
    expect(option('portable', 'requestExecutionLevel')).toBe('user')
  })

  it('installs per-machine so the program folder is not user-writable', () => {
    // The app relaunches itself elevated on request, so a standard user must not
    // be able to swap the executable underneath that prompt.
    expect(option('nsis', 'perMachine')).toBe('true')
  })

  it('keeps the one-click installer flow', () => {
    // perMachine + oneClick is what makes electron-builder mark
    // isAdminRightsRequired on the published update metadata, so electron-updater
    // elevates when applying an update.
    expect(option('nsis', 'oneClick')).toBe('true')
  })

  it('publishes a Windows portable artifact alongside NSIS', () => {
    expect(block('win').some((l) => l.includes('target: portable'))).toBe(true)
    expect(option('portable', 'artifactName')).toBe('TidyDrive-Portable-${version}.${ext}')
    expect((load(CONFIG) as any).afterAllArtifactBuild).toBe('scripts/build-portable-zip.js')
  })

  it('publishes a stable AppImage name for in-place Linux auto-update', () => {
    // Versioned AppImage basenames make electron-updater write a new file and
    // delete the old one, breaking desktop Exec= paths (#401).
    expect(option('appImage', 'artifactName')).toBe('TidyDrive-${arch}.${ext}')
    expect(option('appImage', 'artifactName')).not.toContain('${version}')
  })

  it('keeps versioned Linux deb artifact names', () => {
    expect(option('deb', 'artifactName')).toBe('TidyDrive-${version}-${arch}.${ext}')
  })

  it('publishes Linux AppImage for x64 and arm64', () => {
    // Release matrix builds each arch on a native runner; both must be listed
    // here so --linux --arm64 actually emits an AppImage (#396).
    const linux = block('linux')
    const appImageStart = linux.findIndex((l) => l.includes('target: AppImage'))
    expect(appImageStart).toBeGreaterThanOrEqual(0)
    const nextTarget = linux.findIndex(
      (l, i) => i > appImageStart && l.trimStart().startsWith('- target:')
    )
    const appImageBlock = linux.slice(appImageStart, nextTarget === -1 ? undefined : nextTarget)
    expect(appImageBlock.some((l) => l.trim() === '- x64')).toBe(true)
    expect(appImageBlock.some((l) => l.trim() === '- arm64')).toBe(true)
  })
})

describe('packaging smoke workflow', () => {
  // It only runs on a schedule or a pull request, so a stale name goes unnoticed.
  it('launches the executables the build produces', () => {
    const workflow = load(
      readFileSync(path.resolve(__dirname, '../../.github/workflows/package-smoke.yml'), 'utf-8')
    ) as any
    const { productName } = load(CONFIG) as any
    const { name } = JSON.parse(
      readFileSync(path.resolve(__dirname, '../../package.json'), 'utf-8')
    )
    expect(workflow.jobs.package.strategy.matrix.include.map((job: any) => job.executable)).toEqual(
      [
        `dist/win-unpacked/${productName}.exe`,
        `dist/win-arm64-unpacked/${productName}.exe`,
        `dist/linux-arm64-unpacked/${name}`
      ]
    )
  })
})

describe('Explorer menu entry', () => {
  const script = () =>
    readFileSync(path.resolve(__dirname, '../../resources/installer.nsh'), 'utf-8')
  const macro = (name: string) => script().split(`!macro ${name}`)[1]?.split('!macroend')[0] ?? ''
  const keys = [
    'Software\\Classes\\Directory\\shell\\TidyDriveAnalyze',
    'Software\\Classes\\Drive\\shell\\TidyDriveAnalyze'
  ]

  it('is part of the installer', () => {
    expect((load(CONFIG) as any).nsis.include).toBe('resources/installer.nsh')
  })

  it('is written for folders and drives, and passes the chosen one to the app', () => {
    for (const key of keys) {
      expect(macro('customInstall')).toContain(
        `WriteRegStr SHCTX "${key}\\command" "" '"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" "--analyze=%1"'`
      )
    }
  })

  it('is removed on uninstall, with nothing left behind', () => {
    const written = [...macro('customInstall').matchAll(/WriteRegStr SHCTX "([^"]+)"/g)]
    const removed = [...macro('customUnInstall').matchAll(/DeleteRegKey SHCTX "([^"]+)"/g)]
    const roots = new Set(written.map(([, key]) => key.replace(/\\command$/, '')))
    expect([...roots]).toEqual(keys)
    expect(removed.map(([, key]) => key)).toEqual(keys)
  })
})
