import { basename, dirname, join } from 'path'
import { disk } from '../guided/disk'

/**
 * Whether `path` itself is a junction or symlink. lstat alone is not enough: a junction to
 * `\\?\Volume{...}\` looks like a folder to it, and only the parent's listing marks it.
 * Throws when either cannot be read, so callers refuse what they could not check.
 */
export async function isLink(path: string): Promise<boolean> {
  const info = await disk.lstat(path)
  if (info.isSymbolicLink()) return true
  const parent = dirname(path)
  if (parent === path || !info.isDirectory()) return false

  const entries = await disk.readdir(parent, { withFileTypes: true })
  const name = basename(path).toLowerCase()
  const listed = entries.find((entry) => entry.name.toLowerCase() === name)
  if (listed) return listed.isSymbolicLink()

  // Not listed under this name, as with an 8.3 short name. lstat describes a volume
  // junction's target, not the junction, so file ids cannot tell which entry this is:
  // call it a link if any link beside it leads to the same place.
  const real = await disk.realpath(path)
  for (const entry of entries) {
    if (!entry.isSymbolicLink()) continue
    const other = await disk.realpath(join(parent, entry.name)).catch(() => null)
    if (other?.toLowerCase() === real.toLowerCase()) return true
  }
  return false
}

/** The first of `path` and the folders above it that is a link, or null. */
export async function linkAtOrAbove(path: string): Promise<string | null> {
  for (let current = path; dirname(current) !== current; current = dirname(current))
    if (await isLink(current)) return current
  return null
}
