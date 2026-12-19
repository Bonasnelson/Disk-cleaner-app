/**
 * Windows deletes for good, without asking or reporting it, a file too big for the
 * Recycle Bin. This refuses anything that might not end up in the bin.
 */
import { join } from 'path'
import { disk } from '../guided/disk'
import { execNativeUtf8, execTracked, psUtf8 } from './exec-utf8'
import { isLink, linkAtOrAbove } from './links'
import type { RecycleRefusal } from '../../shared/types'

export type { RecycleRefusal }

const MESSAGES: Record<RecycleRefusal, string> = {
  'too-big':
    'This is bigger than the Recycle Bin on this drive can hold, so Windows would delete it for good. Nothing was removed.',
  'bin-off':
    'The Recycle Bin is turned off for this drive, so this would be deleted for good. Nothing was removed.',
  'no-bin': 'This drive has no Recycle Bin, so this would be deleted for good. Nothing was removed.',
  unchecked: 'The Recycle Bin on this drive could not be checked. Nothing was removed.',
  link: 'This is a link to another place. Nothing was removed.'
}

export class RecycleRefused extends Error {
  constructor(readonly reason: RecycleRefusal) {
    super(MESSAGES[reason])
    this.name = 'RecycleRefused'
  }
}

const SOFTWARE = 'Software\\Microsoft\\Windows\\CurrentVersion'
const BIN_KEY = `HKCU\\${SOFTWARE}\\Explorer\\BitBucket\\Volume`
const POLICY_KEYS = ['HKCU', 'HKLM'].map((hive) => `${hive}\\${SOFTWARE}\\Policies\\Explorer`)
const FIXED_DRIVE = '3'
/** Long enough for one batch of files, short enough to notice a changed setting. */
const REMEMBER_MS = 5000

const limits = new Map<string, { at: number; limit: Promise<number> }>()
const driveTypes = new Map<string, string>()

async function registryNumbers(key: string): Promise<Map<string, number>> {
  const { stdout } = await execNativeUtf8('reg', ['query', key], { timeout: 10_000 })
  return new Map(
    [...stdout.matchAll(/^\s+(\w+)\s+REG_DWORD\s+0x([0-9a-f]+)/gim)].map((match) => [
      match[1],
      parseInt(match[2], 16)
    ])
  )
}

/** A policy key that is not there sets nothing; any other failure is not an answer. */
async function policy(key: string): Promise<Map<string, number>> {
  try {
    return await registryNumbers(key)
  } catch (err) {
    if ((err as { code?: unknown }).code === 1) return new Map()
    throw err
  }
}

async function driveType(letter: string, volume: string): Promise<string> {
  let type = driveTypes.get(volume)
  if (!type) {
    const { stdout } = await execTracked(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        psUtf8(`[int]([System.IO.DriveInfo]::new('${letter}:\\').DriveType)`)
      ],
      { timeout: 10_000 }
    )
    type = stdout.trim()
    driveTypes.set(volume, type)
  }
  return type
}

/** The most bytes one item may have and still go to the bin on this drive. */
async function readLimit(letter: string): Promise<number> {
  const root = `${letter}:\\`
  const listed = await execTracked('mountvol', [root, '/L'], { timeout: 10_000 })
  const volume = listed.stdout.match(/Volume(\{[0-9a-f-]+\})/i)?.[1]
  if (!volume) throw new RecycleRefused('unchecked')
  if ((await driveType(letter, volume)) !== FIXED_DRIVE) throw new RecycleRefused('no-bin')

  const bin = await registryNumbers(`${BIN_KEY}\\${volume}`)
  const capacity = bin.get('MaxCapacity')
  if (capacity === undefined) throw new RecycleRefused('unchecked')
  let limit = capacity * 1024 * 1024

  const policies = await Promise.all(POLICY_KEYS.map(policy))
  if (bin.get('NukeOnDelete') === 1 || policies.some((p) => p.get('NoRecycleFiles') === 1))
    throw new RecycleRefused('bin-off')
  for (const percent of policies.map((p) => p.get('RecycleBinSize'))) {
    if (percent === undefined) continue
    const { blocks, bsize } = await disk.statfs(root)
    limit = Math.min(limit, (blocks * bsize * percent) / 100)
  }
  return limit
}

function limitFor(letter: string): Promise<number> {
  const known = limits.get(letter)
  if (known && Date.now() - known.at < REMEMBER_MS) return known.limit
  const limit = readLimit(letter)
  limits.set(letter, { at: Date.now(), limit })
  limit.catch(() => limits.delete(letter))
  return limit
}

/** Bytes of a file, or of everything in a folder, stopping once it is past `limit`. */
async function sizeUpTo(path: string, limit: number): Promise<number> {
  const info = await disk.lstat(path)
  if (!info.isDirectory()) return info.isSymbolicLink() ? 0 : info.size
  let total = 0
  for (const entry of await disk.readdir(path, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    total += await sizeUpTo(join(path, entry.name), limit - total)
    if (total > limit) break
  }
  return total
}

/** Rejects with `RecycleRefused` unless moving `path` to the Recycle Bin keeps it. */
export async function assertRecyclable(path: string): Promise<void> {
  if (process.platform !== 'win32') return
  if (path.startsWith('\\\\')) throw new RecycleRefused('no-bin')
  try {
    if (await isLink(path)) throw new RecycleRefused('link')
    const real = await disk.realpath(path)
    const letter = real.match(/^([a-z]):\\/i)?.[1].toUpperCase()
    if (!letter) throw new RecycleRefused('no-bin')
    // A folder mounted from another drive would use that drive's bin, not this one.
    if (await linkAtOrAbove(real)) throw new RecycleRefused('link')
    const limit = await limitFor(letter)
    if ((await sizeUpTo(real, limit)) > limit) throw new RecycleRefused('too-big')
  } catch (err) {
    if (err instanceof RecycleRefused) throw err
    throw new RecycleRefused('unchecked')
  }
}
