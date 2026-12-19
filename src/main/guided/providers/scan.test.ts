import { mkdir, mkdtemp, realpath, symlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const denied = vi.hoisted(() => ({ folder: '' }))

vi.mock('fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('fs/promises')>()
  return {
    ...real,
    readdir: (target: string, options?: object) =>
      target === denied.folder
        ? Promise.reject(Object.assign(new Error('denied'), { code: 'EPERM' }))
        : real.readdir(target, options as never)
  }
})

import { scanLocations, type ScanOptions } from './scan'
import { LINK_FORMS, makeJunction, removeMadeUp } from '../../services/made-up-links'

// Making a junction starts Windows tools, which can be slow when the whole suite runs.
vi.setConfig({ testTimeout: 30_000 })

// Every test works on made-up files in its own temporary folder.
describe.skipIf(process.platform !== 'win32')('guided scan', () => {
  let root: string
  let options: ScanOptions

  beforeEach(async () => {
    denied.folder = ''
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'guided-scan-')))
    options = {
      env: {
        SystemDrive: path.join(root, 'system'),
        ProgramData: path.join(root, 'ProgramData'),
        USERPROFILE: path.join(root, 'me'),
        APPDATA: path.join(root, 'Roaming'),
        LOCALAPPDATA: path.join(root, 'Local'),
        TEMP: path.join(root, 'Temp'),
        'ProgramFiles(x86)': path.join(root, 'x86')
      },
      drive: root[0],
      downloads: path.join(root, 'me', 'Downloads'),
      references: [],
      recycleBin: async () => ({ count: 0, size: 0 })
    }
  })

  afterEach(() => removeMadeUp(root))

  async function file(relative: string, bytes = 10, content?: string): Promise<void> {
    const full = path.join(root, relative)
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, content ?? Buffer.alloc(bytes))
  }

  async function rows(over: Partial<ScanOptions> = {}): Promise<string[]> {
    const items = await scanLocations({ ...options, ...over })
    return items.map(
      (item) =>
        `${item.category} ${item.kind} ${item.name} ${item.risk} ${item.size}` +
        (item.needsAdmin ? ' admin' : '')
    )
  }

  it('lists each kind of thing it finds, with size and risk', async () => {
    await file('ProgramData/NVIDIA Corporation/NVIDIA app/UpdateFramework/ota-artifacts/a.bin', 11)
    await file('Local/Ollama/updates_v2/OllamaSetup.exe', 12)
    await file('Local/notes-updater/installer.exe', 13)
    await file('Local/ms-playwright/chromium-1200/chrome.exe', 14)
    await file('me/.cache/selenium/chrome/chrome.exe', 15)
    await file('me/.gradle/wrapper/dists/gradle-8.14-bin/a.zip', 16)
    await file('me/.jdks/temurin-21/release', 17)
    await file('Local/D3DSCache/x.val', 18)
    await file('Local/NVIDIA/DXCache/x.bin', 19)
    await file('Roaming/Code/Crashpad/x.dmp', 20)
    await file('Roaming/Code/Service Worker/CacheStorage/x', 21)
    await file('me/.continue/index/index.sqlite', 22)
    await file('system/SWSetup/sp1/setup.exe', 23)
    await file('system/NVIDIA/DisplayDriver/a.cab', 24)
    await file('system/$WinREAgent/Scratch/a.wim', 25)
    await file('Temp/adobeTemp/a.tmp', 26)
    await file('me/Downloads/vlc-setup.exe', 27)
    await file('me/Downloads/tool.msi', 28)
    await file('me/Downloads/holiday.zip', 29)
    await file('me/Downloads/portable-player.exe', 30)

    expect((await rows()).sort()).toEqual(
      [
        'updates nvidia-update ota-artifacts safe 11 admin',
        'updates ollama-update updates_v2 safe 12',
        'updates app-update notes-updater safe 13',
        'developer playwright-browser chromium-1200 check 14',
        'developer selenium-browser chrome safe 15',
        'developer gradle-distribution gradle-8.14-bin safe 16',
        'developer unused-jdk temurin-21 check 17',
        'caches directx-shader-cache D3DSCache safe 18',
        'caches gpu-shader-cache DXCache safe 19',
        'caches editor-crash-reports Visual Studio Code safe 20',
        'caches editor-service-worker Visual Studio Code safe 21',
        'caches code-index index safe 22',
        'installers pc-maker-setup SWSetup check 23 admin',
        'installers driver-unpack NVIDIA check 24 admin',
        'installers windows-update-leftover $WinREAgent check 25 admin',
        'installers vendor-temp adobeTemp check 26',
        'installers installer-file vlc-setup.exe check 27',
        'installers installer-file tool.msi check 28'
      ].sort()
    )
  })

  it('gives nothing when none of it exists', async () => {
    expect(await rows()).toEqual([])
  })

  it('names game shader caches from the Steam library, on every listed library', async () => {
    const second = path.join(root, 'games')
    await file(
      'x86/Steam/steamapps/libraryfolders.vdf',
      0,
      `"libraryfolders" { "1" { "path" "${second.replaceAll('\\', '\\\\')}" } }`
    )
    await file('games/steamapps/appmanifest_42.acf', 0, '"AppState" { "name" "Sky Farm" }')
    await file('games/steamapps/shadercache/42/a.bin', 31)
    await file('x86/Steam/steamapps/shadercache/7/a.bin', 32)

    expect((await rows()).sort()).toEqual([
      'caches game-shader-cache Game 7 safe 32',
      'caches game-shader-cache Sky Farm safe 31'
    ])
  })

  it('leaves out a developer kit that a setting still points to', async () => {
    await file('me/.jdks/temurin-21/release')
    await file('me/.jdks/zulu-11/release')
    const used = path.join(root, 'me', '.jdks', 'temurin-21')

    expect(await rows({ references: [{ source: 'JAVA_HOME', text: used }] })).toEqual([
      'developer unused-jdk zulu-11 check 10'
    ])
  })

  it('lists only what is on the chosen drive', async () => {
    await file('Local/D3DSCache/x.val')
    const other = root[0].toUpperCase() === 'Q' ? 'R' : 'Q'

    expect(await rows({ drive: other })).toEqual([])
  })

  it('counts the Recycle Bin of the chosen drive only when it has something', async () => {
    const asked: string[] = []
    const items = await scanLocations({
      ...options,
      recycleBin: async (drive) => {
        asked.push(drive)
        return { count: 3, size: 900 }
      }
    })

    expect(asked).toEqual([root[0]])
    expect(items).toMatchObject([
      {
        id: `recycle-bin:${root[0].toLowerCase()}`,
        category: 'recycle-bin',
        kind: 'recycle-bin',
        path: `${root[0].toUpperCase()}:\\$Recycle.Bin`,
        size: 900,
        risk: 'check'
      }
    ])
  })

  it('never lists a link, so a junction cannot lead the list somewhere else', async () => {
    await file('photos/a.jpg')
    await mkdir(path.join(root, 'Local'), { recursive: true })
    await symlink(path.join(root, 'photos'), path.join(root, 'Local', 'fake-updater'), 'junction')
    await symlink(path.join(root, 'photos'), path.join(root, 'Local', 'D3DSCache'), 'junction')

    expect(await rows()).toEqual([])
  })

  it.each(LINK_FORMS)('adds nothing from behind a %s junction', async (form) => {
    await file('photos/a.jpg')
    await file('photos/D3DSCache/b.val')
    await mkdir(path.join(root, 'Local'), { recursive: true })
    const photos = path.join(root, 'photos')
    // As a listed item, as a fixed location and inside a listed item.
    makeJunction(photos, path.join(root, 'Local', 'fake-updater'), form)
    makeJunction(photos, path.join(root, 'Local', 'D3DSCache'), form)
    expect(await rows()).toEqual([])

    await file('Local/notes-updater/installer.exe', 13)
    makeJunction(photos, path.join(root, 'Local', 'notes-updater', 'alias'), form)
    expect(await rows()).toEqual(['updates app-update notes-updater safe 13'])
  })

  it.each(LINK_FORMS)('adds nothing from a location below a %s junction', async (form) => {
    await file('elsewhere/D3DSCache/x.val', 18)
    makeJunction(path.join(root, 'elsewhere'), path.join(root, 'Local'), form)

    expect(await rows()).toEqual([])
  })

  it('marks a folder it could only partly read', async () => {
    await file('Local/D3DSCache/x.val', 18)
    await file('Local/D3DSCache/locked/y.val', 5)
    denied.folder = path.join(root, 'Local', 'D3DSCache', 'locked')

    const items = await scanLocations(options)

    expect(items).toMatchObject([{ kind: 'directx-shader-cache', size: 18, complete: false }])
  })

  it('stops when cancelled', async () => {
    await file('Local/D3DSCache/x.val')

    await expect(scanLocations({ ...options, signal: AbortSignal.abort() })).rejects.toThrow()
  })
})
