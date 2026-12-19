// Acting on a listed item, on real made-up folders in a temporary directory.
import { rm } from 'fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
const shell = vi.hoisted(() => ({
  trashItem: vi.fn(),
  showItemInFolder: vi.fn(),
  openExternal: vi.fn()
}))
vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  app: { isPackaged: false, getPath: () => '' },
  shell,
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      handlers.set(channel, handler)
  }
}))

// What the checks read from this PC, and the bin's settings on it.
const facts = vi.hoisted(() => ({ value: null as unknown }))
vi.mock('../guided/system', () => ({ factsForThisPc: async () => facts.value }))
const recyclable = vi.hoisted(() => vi.fn(async (_path: string) => {}))
vi.mock('../services/recycle-limit', async (actual) => ({
  ...(await actual<typeof import('../services/recycle-limit')>()),
  assertRecyclable: recyclable
}))

import { analyzeFolder, registerDiskAnalyzerIpc, requestFolderAnalysis } from './disk-analyzer.ipc'
import { RecycleRefused } from '../services/recycle-limit'
import { madeUpTree, type MadeUpTree } from '../guided/providers/made-up-tree'
import { makeJunction, removeMadeUp } from '../services/made-up-links'
import type { DiskListing } from '../../shared/types'

registerDiskAnalyzerIpc(() => null)
const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args)
const list = (path: string) => call('disk:children', path) as Promise<DiskListing>
const trash = (path: unknown) => call('disk:trash', path)
const moved: string[] = []

describe.runIf(process.platform === 'win32')('acting on a listed item', { timeout: 30_000 }, () => {
  let tree: MadeUpTree

  beforeEach(async () => {
    tree = await madeUpTree('tidy-actions-')
    moved.length = 0
    vi.clearAllMocks()
    shell.trashItem.mockImplementation(async (path: string) => {
      moved.push(path)
      await rm(path, { recursive: true })
    })
    recyclable.mockResolvedValue(undefined)
    facts.value = {
      protectedFolders: {
        windows: tree.at('Windows'),
        programData: tree.at('ProgramData'),
        roots: [],
        userContent: [tree.at('Documents')]
      },
      running: [],
      references: [],
      exclusions: [],
      findLocks: async () => []
    }
  })
  afterEach(() => removeMadeUp(tree.root))

  /** Analyze the made-up folder and list it, as the page does before offering actions. */
  async function analyzed(folder = tree.root) {
    await analyzeFolder(tree.root)
    return list(folder)
  }

  it('moves a plain file to the Recycle Bin and leaves it out of the sizes', async () => {
    await tree.file('videos/old.iso', 8192)
    await tree.file('videos/keep.bin', 4096)
    await analyzed()
    await list(tree.at('videos'))

    expect(await trash(tree.at('videos/old.iso'))).toEqual({ ok: true })

    expect(moved).toEqual([tree.at('videos/old.iso')])
    const after = await list(tree.root)
    expect(after.items.map((i) => [i.name, i.size])).toEqual([['videos', 4096]])
    // Gone from the list, so it cannot be asked for again.
    expect(await trash(tree.at('videos/old.iso'))).toEqual({ ok: false, reason: 'not-listed' })
  })

  it('refuses what the analyzer never listed, including the analyzed folder', async () => {
    await tree.file('a/deep.iso', 4096)
    await analyzed()

    for (const path of [tree.at('a/deep.iso'), tree.root, 'C:\\Windows', 42]) {
      expect(await trash(path)).toEqual({ ok: false, reason: 'not-listed' })
    }
    expect(moved).toEqual([])
  })

  it.each([
    ['report.docx', 'documents'],
    ['shop.sqlite', 'database']
  ])('refuses a folder holding %s', async (name, check) => {
    await tree.file(`stuff/${name}`, 'made up')
    await analyzed()

    expect(await trash(tree.at('stuff'))).toMatchObject({ ok: false, reason: check })
    expect(moved).toEqual([])
  })

  it('refuses a password file', async () => {
    await tree.file('vault.kdbx', 'made up')
    await analyzed()

    expect(await trash(tree.at('vault.kdbx'))).toEqual({ ok: false, reason: 'secrets' })
    expect(moved).toEqual([])
  })

  it('refuses a file among the documents and photos', async () => {
    await tree.file('Documents/holiday.iso', 4096)
    await analyzed()
    await list(tree.at('Documents'))

    expect(await trash(tree.at('Documents/holiday.iso'))).toMatchObject({
      ok: false,
      reason: 'protected'
    })
    expect(moved).toEqual([])
  })

  it('refuses a folder swapped for a junction after it was listed', async () => {
    await tree.file('cache/a.bin', 4096)
    await tree.file('elsewhere/precious.bin', 4096)
    await analyzed()
    await rm(tree.at('cache'), { recursive: true })
    makeJunction(tree.at('elsewhere'), tree.at('cache'), 'drive-letter')

    expect(await trash(tree.at('cache'))).toMatchObject({ ok: false, reason: 'link' })
    expect(moved).toEqual([])
  })

  it('refuses what the Recycle Bin would delete for good', async () => {
    await tree.file('huge.iso', 4096)
    await analyzed()
    recyclable.mockRejectedValue(new RecycleRefused('too-big'))

    expect(await trash(tree.at('huge.iso'))).toEqual({ ok: false, reason: 'too-big' })
    expect(moved).toEqual([])
  })

  it('reports a failing move and keeps the item listed', async () => {
    await tree.file('stuck.iso', 4096)
    await analyzed()
    shell.trashItem.mockRejectedValue(new Error('made-up failure'))

    expect(await trash(tree.at('stuck.iso'))).toEqual({ ok: false, reason: 'failed' })
    expect(await trash(tree.at('stuck.iso'))).toEqual({ ok: false, reason: 'failed' })
    expect((await list(tree.root)).items.map((i) => i.name)).toEqual(['stuck.iso'])
  })

  it('shows only a listed item in File Explorer', async () => {
    await tree.file('a/b.iso', 4096)
    await analyzed()

    await call('disk:open', tree.at('a'))
    await call('disk:open', tree.at('a/b.iso'))
    await call('disk:open', 'C:\\Windows')

    expect(shell.showItemInFolder.mock.calls).toEqual([[tree.at('a')]])
  })

  it('opens Windows storage settings', async () => {
    await call('disk:open-storage-settings')

    expect(shell.openExternal.mock.calls).toEqual([['ms-settings:storagesense']])
  })
})

describe.runIf(process.platform === 'win32')('a folder chosen in File Explorer', () => {
  let tree: MadeUpTree
  const take = () => call('disk:take-folder-request')
  const send = vi.fn()
  const window = { isDestroyed: () => false, webContents: { send } } as never

  beforeEach(async () => {
    tree = await madeUpTree('tidy-menu-')
    await tree.file('Videos/clip.mp4', 'x')
    vi.clearAllMocks()
  })
  afterEach(() => tree.remove())

  it('waits for the window, which takes it once', async () => {
    requestFolderAnalysis(['app.exe', `--analyze=${tree.at('Videos')}`], window)
    expect(send).toHaveBeenCalledWith('disk:folder-requested')
    expect(await take()).toBe(tree.at('Videos'))
    expect(await take()).toBeNull()
  })

  it('ignores a start without a usable folder', async () => {
    requestFolderAnalysis(['app.exe', `--analyze=${tree.at('gone')}`], window)
    requestFolderAnalysis(['app.exe'], window)
    expect(send).not.toHaveBeenCalled()
    expect(await take()).toBeNull()
  })

  it('analyzes that folder, whose items can then be listed', async () => {
    const node = (await call('disk:analyze-folder', tree.at('Videos'))) as { path: string }
    expect(node.path).toBe(tree.at('Videos'))
    expect((await list(node.path)).items.map((item) => item.name)).toEqual(['clip.mp4'])
  })

  it.each([['\\\\server\\share'], ['relative'], [7]])('refuses to analyze %s', async (path) => {
    await expect(async () => call('disk:analyze-folder', path)).rejects.toThrow('Not a folder')
  })
})
