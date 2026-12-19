import { join } from 'path'
import { setTimeout as delay } from 'timers/promises'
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

/**
 * Delete a file or folder that has passed the checks. Links are never followed or
 * removed, and a folder in use is left whole, not half emptied.
 */
export async function removeTree(root: string, signal?: AbortSignal): Promise<Removal> {
  const removal: Removal = { removedBytes: 0, locked: false, left: [] }
  try {
    const info = await disk.lstat(root)
    if (info.isDirectory()) {
      const { held, movedTo } = await probe(root)
      if (movedTo) return { removedBytes: 0, locked: false, left: [movedTo], movedTo }
      if (held) return { removedBytes: 0, locked: true, left: [root] }
    }
  } catch (error) {
    if (code(error) === 'ENOENT') return removal
  }
  await remove(root, removal, signal)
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

async function remove(path: string, removal: Removal, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  try {
    const info = await disk.lstat(path)
    if (info.isSymbolicLink()) removal.left.push(path)
    else if (info.isDirectory()) {
      for (const name of await disk.readdir(path)) await remove(join(path, name), removal, signal)
      await disk.rmdir(path)
    } else {
      await disk.unlink(path)
      removal.removedBytes += info.size
    }
  } catch (error) {
    if (code(error) === 'ENOENT') return
    removal.locked ||= HELD.has(code(error))
    removal.left.push(path)
  }
}
