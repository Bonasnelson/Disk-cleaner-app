import { constants, type Dirent } from 'fs'
import { join } from 'path'
import { setTimeout as delay } from 'timers/promises'
import { isLink, linkAtOrAbove } from '../services/links'
import { disk } from './disk'

export interface Removal {
  removedBytes: number
  /** Another program is holding something, so deletion could not go ahead. */
  locked: boolean
  /** Paths still there. */
  left: string[]
  /** Where the folder now is, if it could not be given its name back. */
  movedTo?: string
}

const HELD = new Set(['EBUSY', 'EPERM', 'EACCES'])
const code = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? ''

// libuv's UV_FS_O_EXLOCK: nobody else may open, move or delete the file while we have it.
const EXCLUSIVE = process.platform === 'win32' ? 0x10000000 : 0

/**
 * Delete a file or folder that has passed the checks. Links are never followed or
 * removed, and a folder in use is left whole, not half emptied.
 *
 * Another program could swap a folder for a link while we work. So a file is held open
 * in each folder before anything is deleted from it: Windows then refuses to rename that
 * folder or any above it. Only then is the folder's real location compared with where the
 * checks found it.
 */
export async function removeTree(root: string, signal?: AbortSignal): Promise<Removal> {
  const removal: Removal = { removedBytes: 0, locked: false, left: [] }
  let real: string
  try {
    if (await isLink(root)) return { ...removal, left: [root] }
    const info = await disk.lstat(root)
    if (info.isDirectory()) {
      const { held, movedTo } = await probe(root)
      if (movedTo) return { removedBytes: 0, locked: false, left: [movedTo], movedTo }
      if (held) return { removedBytes: 0, locked: true, left: [root] }
    }
    // Where it really is, read before looking for links so that a swap between shows up.
    real = await disk.realpath(root)
    if (await linkAtOrAbove(root)) return { ...removal, left: [root] }
  } catch (error) {
    // Nothing is deleted that could not first be told apart from a link.
    return code(error) === 'ENOENT' ? removal : { ...removal, left: [root] }
  }
  await remove(root, real, removal, signal)
  return removal
}

/** Windows refuses to rename a folder while anything inside it is open. */
async function probe(folder: string): Promise<{ held: boolean; movedTo?: string }> {
  const aside = `${folder}.tidy-probe`
  try {
    await disk.rename(folder, aside)
  } catch (error) {
    return { held: HELD.has(code(error)) }
  }
  // A virus scanner can open the folder between the two renames, so try for a while.
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      await disk.rename(aside, folder)
      return { held: false }
    } catch {
      await delay(attempt * 50)
    }
  }
  return { held: false, movedTo: aside }
}

async function remove(
  path: string,
  real: string,
  removal: Removal,
  signal?: AbortSignal,
  linked = false
): Promise<void> {
  signal?.throwIfAborted()
  await attempt(path, removal, async () => {
    const info = await disk.lstat(path)
    // `linked` is what the folder's listing says, which lstat alone can miss.
    if (linked || info.isSymbolicLink()) removal.left.push(path)
    else if (info.isDirectory()) await removeFolder(path, real, removal, signal)
    else await removeHeld(path, real, removal)
  })
}

async function removeFolder(
  path: string,
  real: string,
  removal: Removal,
  signal?: AbortSignal
): Promise<void> {
  const entries = await disk.readdir(path, { withFileTypes: true })
  const isFile = (entry: Dirent): boolean => !entry.isDirectory() && !entry.isSymbolicLink()
  const pin = await holdOne(path, entries.filter(isFile))
  try {
    if (!(await isAt(path, real))) {
      removal.left.push(path)
      return
    }
    for (const entry of entries) {
      if (entry === pin?.entry) continue
      const child = join(path, entry.name)
      if (!isFile(entry))
        await remove(child, join(real, entry.name), removal, signal, entry.isSymbolicLink())
      else if (pin) {
        signal?.throwIfAborted()
        await attempt(child, removal, () => unlinkCounting(child, removal))
      } else {
        // Nothing holds this folder still, so nothing is deleted from it.
        removal.locked = true
        removal.left.push(child)
      }
    }
    if (pin) {
      // Our own hold has to let go before the file can be deleted.
      await pin.handle.close()
      const last = join(path, pin.entry.name)
      await attempt(last, removal, () => removeHeld(last, join(real, pin.entry.name), removal))
    }
  } finally {
    await pin?.handle.close()
  }
  await disk.rmdir(path)
}

/** Open a file here, shared with nobody where possible. Null when none can be opened. */
async function holdOne(folder: string, files: Dirent[]) {
  for (const flags of [constants.O_RDONLY | EXCLUSIVE, constants.O_RDONLY])
    for (const entry of files) {
      try {
        return { entry, handle: await disk.open(join(folder, entry.name), flags) }
      } catch {
        // Held by another program, or gone: try the next.
      }
    }
  return null
}

/** Delete one file while holding it open, so its folder cannot move under the delete. */
async function removeHeld(path: string, real: string, removal: Removal): Promise<void> {
  const handle = await disk.open(path, constants.O_RDONLY)
  try {
    if (await isAt(path, real)) await unlinkCounting(path, removal)
    else removal.left.push(path)
  } finally {
    await handle.close()
  }
}

async function unlinkCounting(path: string, removal: Removal): Promise<void> {
  const { size } = await disk.lstat(path)
  await disk.unlink(path)
  removal.removedBytes += size
}

/** Whether the path still leads where the checks found it, through no link. */
async function isAt(path: string, real: string): Promise<boolean> {
  return (await disk.realpath(path)).toLowerCase() === real.toLowerCase()
}

/** A path that cannot be removed is reported, and the rest carries on. */
async function attempt(
  path: string,
  removal: Removal,
  action: () => Promise<void>
): Promise<void> {
  try {
    await action()
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    if (code(error) === 'ENOENT') return
    removal.locked ||= HELD.has(code(error))
    removal.left.push(path)
  }
}
