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

import { analyzeFolder, fileTypesUnder } from './disk-analyzer.ipc'
import { madeUpTree, type MadeUpTree } from '../guided/providers/made-up-tree'
import { LINK_FORMS, makeJunction } from '../services/made-up-links'

describe('analysis of a folder', { timeout: 30_000 }, () => {
  let tree: MadeUpTree
  beforeEach(async () => {
    tree = await madeUpTree('tidy-analyzer-')
  })
  afterEach(async () => tree.remove())

  it('finds a file eight folders deep in the total and file types', async () => {
    await tree.file('a/b/c/d/e/f/g/h/deep.iso', 8192)

    const root = await analyzeFolder(tree.root)

    expect(root.size).toBe(8192)
    expect(await fileTypesUnder(tree.root)).toEqual([
      { extension: '.iso', totalSize: 8192, fileCount: 1 }
    ])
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
  })

  it.runIf(process.platform === 'win32')(
    'counts a compressed file at its size on the disk',
    async () => {
      const zeros = await tree.file('c/zeros.log', 4 * 1024 * 1024)
      await tree.file('c/plain.bin', 8192)
      execFileSync('compact', ['/c', zeros], { stdio: 'ignore' })

      const root = await analyzeFolder(tree.root)

      expect(root.size).toBe(8192)
    }
  )

  it.each(LINK_FORMS)('adds nothing for a %s junction', async (form) => {
    await tree.file('outside/secret.bin', 8192)
    await tree.file('in/own.bin', 4096)
    makeJunction(tree.at('outside'), tree.at('in/link'), form)

    const root = await analyzeFolder(tree.at('in'))

    expect(root.size).toBe(4096)
    expect(await fileTypesUnder(tree.at('in'))).toEqual([
      { extension: '.bin', totalSize: 4096, fileCount: 1 }
    ])
  })
})
