// Real made-up files; only the Windows commands that read drive settings are stood in for.
import { mkdir } from 'fs/promises'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

const windows = vi.hoisted(() => ({
  volume: {} as Record<string, number>,
  policy: {} as Record<string, number>,
  driveType: '3',
  binMissing: false,
  mountvolFails: false,
  policyFails: false
}))

const regOutput = (key: string, values: Record<string, number>): string =>
  `\r\n${key}\r\n` +
  Object.entries(values)
    .map(([name, value]) => `    ${name}    REG_DWORD    0x${value.toString(16)}\r\n`)
    .join('') +
  '\r\n'

vi.mock('./exec-utf8', () => ({
  psUtf8: (command: string) => command,
  execTracked: async (file: string) => {
    if (file === 'mountvol') {
      if (windows.mountvolFails) throw new Error('The parameter is incorrect.')
      return { stdout: '    \\\\?\\Volume{0608bf5d-fa93-4e7f-b9fb-8826a91418d6}\\\r\n', stderr: '' }
    }
    return { stdout: `${windows.driveType}\r\n`, stderr: '' }
  },
  execNativeUtf8: async (_tool: string, args: string[]) => {
    const key = args[1]
    const missing = Object.assign(new Error('The system was unable to find the key.'), { code: 1 })
    if (key.includes('BitBucket')) {
      if (windows.binMissing) throw missing
      return { stdout: regOutput(key, windows.volume), stderr: '' }
    }
    if (windows.policyFails) throw new Error('Operation cancelled')
    if (!key.startsWith('HKCU') || !Object.keys(windows.policy).length) throw missing
    return { stdout: regOutput(key, windows.policy), stderr: '' }
  }
}))

import { makeJunction } from './made-up-links'
import { madeUpTree, type MadeUpTree } from '../guided/providers/made-up-tree'

const MB = 1024 * 1024
let tree: MadeUpTree
let assertRecyclable: (path: string) => Promise<void>

beforeEach(async () => {
  Object.assign(windows, {
    volume: { MaxCapacity: 100, NukeOnDelete: 0 },
    policy: {},
    driveType: '3',
    binMissing: false,
    mountvolFails: false,
    policyFails: false
  })
  // Settings are remembered for a few seconds, so each case needs a fresh module.
  vi.resetModules()
  assertRecyclable = (await import('./recycle-limit')).assertRecyclable
  tree = await madeUpTree('recycle-limit-')
})

afterEach(async () => {
  await tree.remove()
})

const refusal = async (path: string): Promise<string | null> =>
  assertRecyclable(path).then(
    () => null,
    (err: { reason?: string }) => err.reason ?? 'other error'
  )

describe.runIf(process.platform === 'win32')('assertRecyclable', () => {
  it('allows a file the Recycle Bin can hold', async () => {
    expect(await refusal(await tree.large('small.bin', 100 * MB))).toBeNull()
  })

  it('refuses a file bigger than the Recycle Bin, which Windows would delete for good', async () => {
    expect(await refusal(await tree.large('big.bin', 100 * MB + 1))).toBe('too-big')
  })

  it('adds up everything inside a folder', async () => {
    await tree.large('folder/a.bin', 60 * MB)
    await tree.large('folder/deeper/b.bin', 60 * MB)
    expect(await refusal(tree.at('folder'))).toBe('too-big')
    expect(await refusal(tree.at('folder/deeper'))).toBeNull()
  })

  it('does not count what a link inside the folder leads to', async () => {
    await tree.large('elsewhere/big.bin', 500 * MB)
    await mkdir(tree.at('folder'))
    makeJunction(tree.at('elsewhere'), tree.at('folder/link'), 'drive-letter')
    expect(await refusal(tree.at('folder'))).toBeNull()
  })

  it('refuses an item that is itself a link', async () => {
    await tree.file('elsewhere/a.txt')
    makeJunction(tree.at('elsewhere'), tree.at('link'), 'drive-letter')
    expect(await refusal(tree.at('link'))).toBe('link')
  })

  it('refuses everything when the Recycle Bin is turned off', async () => {
    windows.volume = { MaxCapacity: 100, NukeOnDelete: 1 }
    expect(await refusal(await tree.file('a.txt'))).toBe('bin-off')
  })

  it('treats a drive without the off switch as on', async () => {
    windows.volume = { MaxCapacity: 100 }
    expect(await refusal(await tree.file('a.txt'))).toBeNull()
  })

  it('refuses when the drive has no Recycle Bin settings', async () => {
    windows.binMissing = true
    expect(await refusal(await tree.file('a.txt'))).toBe('unchecked')
  })

  it('refuses when the size limit is not written down', async () => {
    windows.volume = { NukeOnDelete: 0 }
    expect(await refusal(await tree.file('a.txt'))).toBe('unchecked')
  })

  it('refuses when the drive cannot be identified', async () => {
    windows.mountvolFails = true
    expect(await refusal(await tree.file('a.txt'))).toBe('unchecked')
  })

  it('refuses on a removable drive, which has no Recycle Bin', async () => {
    windows.driveType = '2'
    expect(await refusal(await tree.file('a.txt'))).toBe('no-bin')
  })

  it('refuses a network path', async () => {
    expect(await refusal('\\\\server\\share\\a.txt')).toBe('no-bin')
  })

  it('obeys a policy that turns the Recycle Bin off', async () => {
    windows.policy = { NoRecycleFiles: 1 }
    expect(await refusal(await tree.file('a.txt'))).toBe('bin-off')
  })

  it('obeys a policy that makes the Recycle Bin smaller', async () => {
    windows.volume = { MaxCapacity: 0xffffff }
    windows.policy = { RecycleBinSize: 0 }
    expect(await refusal(await tree.file('a.txt'))).toBe('too-big')
  })

  it('refuses when the policies cannot be read', async () => {
    windows.policyFails = true
    expect(await refusal(await tree.file('a.txt'))).toBe('unchecked')
  })

  it('says in plain words that nothing was removed', async () => {
    const big = await tree.large('big.bin', 200 * MB)
    await expect(assertRecyclable(big)).rejects.toThrow(
      'This is bigger than the Recycle Bin on this drive can hold, so Windows would delete it for good. Nothing was removed.'
    )
  })
})
