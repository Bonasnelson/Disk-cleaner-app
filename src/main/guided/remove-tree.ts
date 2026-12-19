import { join } from 'path'
import { disk } from './disk'

export interface Removal {
  removedBytes: number
  /** Another program is holding something, so deletion could not go ahead. */
  locked: boolean
  /** Paths still there. */
  left: string[]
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
    if (info.isDirectory() && (await inUse(root))) {
      return { removedBytes: 0, locked: true, left: [root] }
    }
  } catch (error) {
    if (code(error) === 'ENOENT') return removal
  }
  await remove(root, removal, signal)
  return removal
}

/** Windows refuses to rename a folder while anything inside it is open. */
async function inUse(folder: string): Promise<boolean> {
  const probe = `${folder}.tidy-probe`
  try {
    await disk.rename(folder, probe)
  } catch (error) {
    return HELD.has(code(error))
  }
  await disk.rename(probe, folder)
  return false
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
