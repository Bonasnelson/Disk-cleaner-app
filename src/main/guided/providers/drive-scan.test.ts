import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstalledProgram } from '../../../shared/types'
import { scanDrive, type DriveScanOptions } from './drive-scan'
import { madeUpTree, type MadeUpTree } from './made-up-tree'

const DAY = 24 * 60 * 60 * 1000

describe.skipIf(process.platform !== 'win32')('scan of one drive', () => {
  let tree: MadeUpTree
  let options: DriveScanOptions

  beforeEach(async () => {
    tree = await madeUpTree('guided-drive-')
    options = {
      env: {
        // Made up, so no test reads the real system drive.
        SystemDrive: tree.at('system'),
        USERPROFILE: tree.at('me'),
        APPDATA: tree.at('Roaming'),
        LOCALAPPDATA: tree.at('Local'),
        ProgramData: tree.at('ProgramData'),
        ProgramFiles: tree.at('pf'),
        TEMP: tree.at('Temp')
      },
      drive: tree.root[0],
      downloads: tree.at('me/Downloads'),
      references: [],
      running: [],
      recycleBin: async () => ({ count: 0, size: 0 }),
      inventory: async () => ({ programs: [], storeApps: [], pythons: [] }),
      // One small program: a real PC never answers with none.
      installedPrograms: async () => [
        {
          id: 'a',
          displayName: 'Paint Shed',
          estimatedSize: 1,
          installDate: '',
          installLocation: '',
          displayIcon: '',
          displayVersion: ''
        } as InstalledProgram
      ],
      antivirus: async () => [],
      ownFolders: [],
      now: Date.now() + 40 * DAY
    }
    await tree.file('Local/notes-updater/installer.exe', 10)
    await tree.file('Local/OldGame/data.bin', 11)
    await tree.file('me/.claude/projects/p/11111111-1111-4111-8111-111111111111.jsonl', '{}\n')
    await tree.file('me/.jdks/temurin-21/release', 'JAVA_VERSION="21"\n')
    await tree.file('pf/Java/jdk-17/release', 'JAVA_VERSION="17"\n')
    await tree.file('me/Downloads/AdobeGenP/readme.txt', 1)
  })

  afterEach(async () => {
    await tree.remove()
  })

  it('can leave out the large programs and still use the program list', async () => {
    const installedPrograms = async () => [
      {
        id: 'b',
        displayName: 'Big Studio',
        estimatedSize: 2 * 1024 ** 3,
        installDate: '20200101',
        installLocation: '',
        displayIcon: '',
        displayVersion: ''
      } as InstalledProgram
    ]
    const kinds = async (skipUnusedPrograms: boolean) => {
      const scan = await scanDrive({ ...options, installedPrograms, skipUnusedPrograms })
      expect(scan.unavailable).toEqual([])
      return scan.items.map((item) => item.kind)
    }

    const all = await kinds(false)

    expect(all).toContain('unused-program')
    expect(await kinds(true)).toEqual(all.filter((kind) => kind !== 'unused-program'))
  })

  it('brings the parts together, each folder listed once', async () => {
    const scan = await scanDrive(options)

    expect(scan.items.map((item) => `${item.category} ${item.kind}`)).toEqual([
      'updates app-update',
      'developer unused-jdk',
      'leftovers removed-program',
      'ai-sessions ai-claude',
      'runtimes runtime-java'
    ])
    expect(scan.warnings).toEqual([
      { kind: 'licence-bypass', names: [tree.at('me/Downloads/AdobeGenP')] }
    ])
    expect(scan.unavailable).toEqual([])
  })

  it('lists nothing from a part it could not work out, and says which', async () => {
    const failing = async (): Promise<never> => {
      throw new Error('not available')
    }

    const scan = await scanDrive({
      ...options,
      inventory: failing,
      installedPrograms: failing,
      antivirus: failing
    })

    expect(scan.items.map((item) => item.category)).toEqual(['updates', 'developer', 'ai-sessions'])
    expect(scan.unavailable).toEqual(['leftovers', 'runtimes', 'programs', 'antivirus'])
  })

  it('does not guess what was removed when running programs could not be listed', async () => {
    const scan = await scanDrive({ ...options, running: null })

    expect(scan.items.filter((item) => item.category === 'leftovers')).toEqual([])
    expect(scan.unavailable).toEqual(['leftovers'])
  })

  it('treats an empty program list as one it could not read', async () => {
    const scan = await scanDrive({ ...options, installedPrograms: async () => [] })

    expect(scan.unavailable).toEqual(['programs'])
  })

  it('stops when cancelled', async () => {
    await expect(scanDrive({ ...options, signal: AbortSignal.abort() })).rejects.toThrow()
  })
})
