import type { GuidedItem } from '../../../shared/guided-types'
import { inspectTree } from '../inspect-tree'

type Meta = Pick<GuidedItem, 'name' | 'category' | 'kind' | 'risk'> &
  Partial<Pick<GuidedItem, 'needsAdmin' | 'rebuildableCache'>>

/** A row for these paths, or null when there is nothing in them. */
export async function measureItem(
  paths: string[],
  meta: Meta,
  signal?: AbortSignal
): Promise<GuidedItem | null> {
  let size = 0
  let lastChanged = 0
  let complete = true
  for (const path of paths) {
    const tree = await inspectTree(path, { signal })
    size += tree.size
    lastChanged = Math.max(lastChanged, tree.lastChanged)
    complete &&= !tree.unreadable
  }
  if (size === 0 && complete) return null
  const [path, ...also] = paths
  return {
    needsAdmin: false,
    rebuildableCache: false,
    ...meta,
    id: path.toLowerCase(),
    path,
    size,
    lastChanged,
    complete,
    ...(also.length ? { also } : {})
  }
}

export function onDrive(path: string, drive: string): boolean {
  return path.slice(0, 2).toUpperCase() === `${drive.charAt(0).toUpperCase()}:`
}
