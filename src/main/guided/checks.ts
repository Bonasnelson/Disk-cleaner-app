import { lstat } from 'fs/promises'
import { dirname, resolve, win32 } from 'path'
import type { CheckFailure, CheckId, SecretKind } from '../../shared/guided-types'
import type { CleanerBlocker } from '../../shared/types'
import { isExcluded } from '../services/file-utils'
import { inspectTree, type TreeReport } from './inspect-tree'
import { isWithin, protectedReason, type ProtectedFolders } from './protected-paths'

export type { CheckFailure, CheckId }

/** Somewhere a folder path can be written down: a command line, a variable, a setting. */
export interface Reference {
  source: string
  text: string
}

export interface SystemFacts {
  protectedFolders: ProtectedFolders
  /** Null when they could not be read, which refuses every item. */
  running: Reference[] | null
  references: Reference[] | null
  exclusions: string[]
  /** Must reject, not return nothing, when it cannot find out. */
  findLocks: (files: string[]) => Promise<CleanerBlocker[]>
}

export interface ItemReport {
  failures: CheckFailure[]
  /** What would be lost for good; a non-empty list needs its own confirmation. */
  holds: SecretKind[]
  size: number
  lastChanged: number
  /** False when part of the item could not be read, so the size is a minimum. */
  complete: boolean
}

export async function checkItem(
  item: { path: string; rebuildableCache?: boolean },
  facts: SystemFacts,
  signal?: AbortSignal
): Promise<ItemReport> {
  const path = resolve(item.path)
  const reason = protectedReason(path, facts.protectedFolders)
  if (reason) return refused({ check: 'protected', detail: reason })
  const way = await linkOnTheWay(path)
  if (way) return refused(way)

  const tree = await inspectTree(path, {
    signal,
    excludedPatterns: facts.exclusions.filter((exclusion) => exclusion.startsWith('*.'))
  })
  const failures = [
    ...contentFailures(path, tree, facts, !!item.rebuildableCache),
    ...useFailures(path, facts),
    ...(await lockFailures(tree.lockCandidates, facts))
  ]
  return {
    failures,
    holds: [...tree.secrets].sort(),
    size: tree.size,
    lastChanged: tree.lastChanged,
    complete: !tree.unreadable
  }
}

function refused(failure: CheckFailure): ItemReport {
  return { failures: [failure], holds: [], size: 0, lastChanged: 0, complete: false }
}

/** A junction or symlink at the item or above it would lead the delete elsewhere. */
async function linkOnTheWay(path: string): Promise<CheckFailure | null> {
  for (let current = path; dirname(current) !== current; current = dirname(current)) {
    try {
      if ((await lstat(current)).isSymbolicLink())
        return { check: 'link', detail: `${current} is a link to another place` }
    } catch {
      return { check: 'not-checked', detail: `${current} could not be read` }
    }
  }
  return null
}

function contentFailures(
  path: string,
  tree: TreeReport,
  facts: SystemFacts,
  rebuildableCache: boolean
): CheckFailure[] {
  const excluded =
    tree.excluded ??
    facts.exclusions.find(
      (exclusion) =>
        !exclusion.startsWith('*.') && (isExcluded(path, [exclusion]) || isWithin(exclusion, path))
    )
  const found: Array<[CheckId, string | undefined]> = [
    ['link', tree.link],
    ['unreadable', tree.unreadable],
    ['unsaved-work', tree.unsaved],
    ['database', rebuildableCache ? undefined : tree.database],
    ['documents', tree.document],
    ['excluded', excluded]
  ]
  return found.flatMap(([check, detail]) => (detail ? [{ check, detail }] : []))
}

/** Is the folder path written in this text, on its own or with something below it? */
export function mentions(text: string, folder: string): boolean {
  const haystack = text.toLowerCase().replace(/\//g, '\\').replace(/\\\\/g, '\\')
  const needle = win32.normalize(folder).toLowerCase().replace(/\\+$/, '')
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
    const next = haystack[at + needle.length]
    if (next === undefined || /[\\;"',<>|\s]/.test(next)) return true
  }
  return false
}

function useFailures(path: string, facts: SystemFacts): CheckFailure[] {
  const sources: Array<[CheckId, Reference[] | null, string]> = [
    ['in-use', facts.running, 'running programs could not be listed'],
    ['referenced', facts.references, 'settings and shortcuts could not be read']
  ]
  return sources.flatMap(([check, references, unreadable]): CheckFailure[] => {
    if (!references) return [{ check: 'not-checked', detail: unreadable }]
    const match = references.find((reference) => mentions(reference.text, path))
    return match ? [{ check, detail: match.source }] : []
  })
}

// Restart Manager refuses a path past Windows' old length limit and then answers for
// none of them. Removal still finds a held file of any length before it deletes.
const LONGEST_LOOKUP_PATH = 259

async function lockFailures(candidates: string[], facts: SystemFacts): Promise<CheckFailure[]> {
  const files = candidates.filter((file) => file.length <= LONGEST_LOOKUP_PATH)
  if (files.length === 0) return []
  try {
    const blockers = await facts.findLocks(files)
    if (blockers.length === 0) return []
    return [{ check: 'locked', detail: blockers.map((blocker) => blocker.name).join(', ') }]
  } catch {
    return [{ check: 'not-checked', detail: 'open files could not be checked' }]
  }
}
