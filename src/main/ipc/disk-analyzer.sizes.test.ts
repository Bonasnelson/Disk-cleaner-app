// Sizes and listings measured on real made-up folders in a temporary directory.
import { execFileSync } from 'child_process'
import { link } from 'fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      handlers.set(channel, handler)
  }
}))

import { analyzeFolder, fileTypesUnder, registerDiskAnalyzerIpc } from './disk-analyzer.ipc'
import { madeUpTree, type MadeUpTree } from '../guided/providers/made-up-tree'
import { LINK_FORMS, makeJunction } from '../services/made-up-links'
import type { DiskListing } from '../../shared/types'

registerDiskAnalyzerIpc(() => null)
const open = (path: unknown) => handlers.get('disk:children')!({}, path) as Promise<DiskListing>
const named = (listing: DiskListing) => listing.items.map((i) => [i.name, i.size])
const nothing = { items: [], rest: { count: 0, size: 0 } }

describe('analysis of a folder', { timeout: 30_000 }, () => {
  let tree: MadeUpTree
  beforeEach(async () => {
    tree = await madeUpTree('tidy-analyzer-')
  })
  afterEach(async () => tree.remove())

  it('finds a file eight folders deep in file types and in its folder', async () => {
    await tree.file('a/b/c/d/e/f/g/h/deep.iso', 8192)

    const root = await analyzeFolder(tree.root)

    expect(root.size).toBe(8192)
    expect(await fileTypesUnder(tree.root)).toEqual([
      { extension: '.iso', totalSize: 8192, fileCount: 1 }
    ])
    expect(await open(tree.at('a/b/c/d/e/f/g/h'))).toEqual({
      items: [
        {
          name: 'deep.iso',
          path: tree.at('a/b/c/d/e/f/g/h/deep.iso'),
          size: 8192,
          isFile: true
        }
      ],
      rest: { count: 0, size: 0 }
    })
  })

  it('counts a file with two hard links once', async () => {
    await tree.file('one/big.bin', 8192)
    await tree.file('two/own.txt', 4096)
    await link(tree.at('one/big.bin'), tree.at('two/again.bin'))

    const root = await analyzeFolder(tree.root)

    expect(root.size).toBe(12288)
    expect((await fileTypesUnder(tree.root)).find((t) => t.extension === '.bin')).toEqual({
      extension: '.bin',
      totalSize: 8192,
      fileCount: 1
    })
    const listed = [...named(await open(tree.at('one'))), ...named(await open(tree.at('two')))]
    expect(listed.reduce((sum, [, size]) => sum + (size as number), 0)).toBe(12288)
  })

  it.runIf(process.platform === 'win32')(
    'counts a compressed file at its size on the disk',
    async () => {
      const zeros = await tree.file('c/zeros.log', 4 * 1024 * 1024)
      await tree.file('c/plain.bin', 8192)
      execFileSync('compact', ['/c', zeros], { stdio: 'ignore' })

      const root = await analyzeFolder(tree.root)

      expect(root.size).toBe(8192)
      expect(named(await open(tree.at('c')))).toEqual([
        ['plain.bin', 8192],
        ['zeros.log', 0]
      ])
    }
  )

  it.each(LINK_FORMS)('adds nothing for a %s junction', async (form) => {
    await tree.file('outside/secret.bin', 8192)
    await tree.file('in/own.bin', 4096)
    makeJunction(tree.at('outside'), tree.at('in/link'), form)

    const root = await analyzeFolder(tree.at('in'))

    expect(root.size).toBe(4096)
    expect(named(await open(tree.at('in')))).toEqual([['own.bin', 4096]])
    expect(await open(tree.at('in/link'))).toEqual(nothing)
    expect(await fileTypesUnder(tree.at('in'))).toEqual([
      { extension: '.bin', totalSize: 4096, fileCount: 1 }
    ])
  })

  it('returns nothing for a path outside the analysis', async () => {
    await tree.file('in/own.bin', 4096)
    await tree.file('outside/other.bin', 4096)

    await analyzeFolder(tree.at('in'))

    expect(await open(tree.at('outside'))).toEqual(nothing)
    expect(await open(tree.root)).toEqual(nothing)
    expect(await open(`${tree.at('in')}/../outside`)).toEqual(nothing)
    expect(await open(42)).toEqual(nothing)
  })

  it('lists the 500 biggest and sums the rest', async () => {
    for (let i = 0; i < 500; i++) await tree.file(`many/big-${i}.bin`, 8192)
    for (let i = 0; i < 3; i++) await tree.file(`many/small-${i}.bin`, 4096)

    await analyzeFolder(tree.root)
    const listing = await open(tree.at('many'))

    expect(listing.items).toHaveLength(500)
    expect(listing.items.every((item) => item.size === 8192)).toBe(true)
    expect(listing.rest).toEqual({ count: 3, size: 12288 })
  })
})
