import { execFile } from 'child_process'
import { access, mkdir, readdir, readFile, rm, writeFile } from 'fs/promises'
import { promisify } from 'util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GuidedItem } from '../../shared/guided-types'
import type { SystemFacts } from './checks'
import {
  elevatedArguments,
  elevateThroughWindows,
  machineEnvironment,
  runElevatedStep,
  startAndWaitScript
} from './elevated'
import { protectedFolders } from './protected-paths'
import { madeUpTree, type MadeUpTree } from './providers/made-up-tree'
import { measureItem } from './providers/measure'

describe('the elevated step', () => {
  let tree: MadeUpTree
  let facts: SystemFacts

  beforeEach(async () => {
    tree = await madeUpTree('tidy-elevated-')
    await tree.file('userdata/settings.json', '{}')
    facts = {
      protectedFolders: protectedFolders(
        {
          SystemRoot: tree.at('Windows'),
          ProgramData: tree.at('ProgramData'),
          USERPROFILE: tree.at('user')
        },
        {
          documents: tree.at('user/Documents'),
          pictures: tree.at('user/Pictures'),
          videos: tree.at('user/Videos'),
          music: tree.at('user/Music'),
          desktop: tree.at('user/Desktop'),
          downloads: tree.at('user/Downloads')
        }
      ),
      running: [],
      references: [],
      exclusions: [],
      findLocks: async () => []
    }
  })

  afterEach(async () => {
    await tree.remove()
  })

  const exists = (relative: string): Promise<boolean> =>
    access(tree.at(relative)).then(
      () => true,
      () => false
    )

  const row = async (relative: string, needsAdmin = true): Promise<GuidedItem> => {
    const item = await measureItem([tree.at(relative)], {
      name: relative,
      category: 'updates',
      kind: 'test-update',
      risk: 'safe',
      needsAdmin
    })
    return item as GuidedItem
  }

  /** What the second, administrator, copy of the app does with its two arguments. */
  const child = (found: GuidedItem[], argv: string[]) =>
    runElevatedStep(elevatedArguments(argv)!, {
      scan: async () => found,
      cleanup: {
        facts: async () => facts,
        recycleBin: {
          query: async () => ({ count: 0, size: 0 }),
          empty: async () => ({ payloadsFailed: 0 })
        },
        freeSpace: async () => 0
      }
    })

  const parent = (launch: (args: string[]) => Promise<void>) =>
    elevateThroughWindows({ folder: tree.at('userdata'), launch })

  it('cleans the reviewed rows that its own scan lists for an administrator', async () => {
    await tree.file('one/a.bin', 10)
    await tree.file('two/b.bin', 20)
    const reviewed = [await row('one'), await row('two')]
    const found = [await row('one'), await row('two')]

    const outcomes = await parent((args) => child(found, args))([reviewed[0]], [])

    expect(outcomes).toEqual([{ id: reviewed[0].id, outcome: 'removed', removedBytes: 10 }])
    expect([await exists('one'), await exists('two')]).toEqual([false, true])
    expect(await readdir(tree.at('userdata'))).toEqual(['settings.json'])
  })

  it('leaves what its own scan does not list as needing an administrator', async () => {
    await tree.file('mine/a.bin', 10)
    await tree.file('gone/b.bin', 20)
    const reviewed = [await row('mine'), await row('gone')]

    const outcomes = await parent((args) => child([], args))(reviewed, [])
    const asUser = await parent(async (args) => child([await row('mine', false)], args))(
      reviewed,
      []
    )

    expect(outcomes).toEqual([])
    expect(asUser).toEqual([])
    expect([await exists('mine/a.bin'), await exists('gone/b.bin')]).toEqual([true, true])
  })

  it('leaves a folder that changed since the user reviewed it', async () => {
    await tree.file('one/a.bin', 10)
    const reviewed = await row('one')
    await tree.file('one/new.bin', 1)
    const found = [await row('one')]

    const outcomes = await parent((args) => child(found, args))([reviewed], [])

    expect(outcomes).toEqual([
      { id: reviewed.id, outcome: 'skipped', reason: 'changed', removedBytes: 0 }
    ])
    expect(await exists('one/new.bin')).toBe(true)
  })

  it('does nothing when the request was changed after it was written', async () => {
    await tree.file('one/a.bin', 10)
    await tree.file('two/b.bin', 20)
    const found = [await row('one'), await row('two')]

    const outcomes = await parent(async (args) => {
      const { requestPath } = elevatedArguments(args)!
      const text = await readFile(requestPath, 'utf-8')
      await writeFile(requestPath, text.replace('one', 'two'))
      await child(found, args)
    })([await row('one')], [])

    expect(outcomes).toBeNull()
    expect([await exists('one/a.bin'), await exists('two/b.bin')]).toEqual([true, true])
  })

  it('reports nothing done when Windows does not allow the step, and keeps no files', async () => {
    await tree.file('one/a.bin', 10)

    const outcomes = await parent(async () => {
      throw new Error('The operation was canceled by the user.')
    })([await row('one')], [])

    expect(outcomes).toBeNull()
    expect(await readdir(tree.at('userdata'))).toEqual(['settings.json'])
  })

  it('keeps the answer when the request file cannot be removed', async () => {
    await tree.file('one/a.bin', 10)
    const reviewed = await row('one')
    const found = [await row('one')]

    const outcomes = await parent(async (args) => {
      await child(found, args)
      const { requestPath } = elevatedArguments(args)!
      // A folder in its place: removing it as a file fails.
      await rm(requestPath)
      await mkdir(requestPath)
    })([reviewed], [])

    expect(outcomes).toEqual([{ id: reviewed.id, outcome: 'removed', removedBytes: 10 }])
  })

  it('takes no request from a file it did not name', () => {
    const hash = 'a'.repeat(64)
    expect(
      elevatedArguments(['app.exe', '--guided-elevated=C:\\x\\notes.json', `--guided-hash=${hash}`])
    ).toBeNull()
    expect(elevatedArguments(['app.exe'])).toBeNull()
  })

  it.runIf(process.platform === 'win32')(
    'takes the system folders from Windows, not from variables a program can change',
    async () => {
      const env = await machineEnvironment(
        { ...process.env, ProgramData: tree.at('pd'), ProgramFiles: tree.at('pf') },
        async (script, inherited) => {
          const args = ['-NoProfile', '-NonInteractive', '-Command', script]
          return (await promisify(execFile)('powershell.exe', args, { env: inherited })).stdout
        }
      )

      expect(env.ProgramData?.toLowerCase()).toBe('c:\\programdata')
      expect(env.ProgramFiles?.toLowerCase()).toBe('c:\\program files')
      expect(env.SystemDrive?.toLowerCase()).toBe('c:')
    },
    30_000
  )

  it.runIf(process.platform === 'win32')(
    'passes arguments with spaces and quotes through to the new process',
    async () => {
      const out = tree.at('userdata/args out.json')
      await tree.file('print args.js', 0)
      await writeFile(
        tree.at('print args.js'),
        'require("fs").writeFileSync(process.argv[2], JSON.stringify(process.argv.slice(3)))'
      )
      const sent = ['--guided-elevated=C:\\Users\\O’Brien Smith\\a b.json', "it's"]
      // The same script, without asking Windows for administrator rights.
      const script = startAndWaitScript(process.execPath, [
        tree.at('print args.js'),
        out,
        ...sent
      ]).replace(' -Verb RunAs', '')

      await promisify(execFile)('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        script
      ])

      expect(JSON.parse(await readFile(out, 'utf-8'))).toEqual(sent)
    },
    30_000
  )
})
