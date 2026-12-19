import type {
  CheckFailure,
  CleanupReason,
  CleanupReport,
  CleanupRequest,
  GuidedItem,
  ItemCheck,
  ItemOutcome,
  SecretKind
} from '../../shared/guided-types'
import { checkItem, type SystemFacts } from './checks'
import { removeTree } from './remove-tree'

export interface CleanupDeps {
  /** Collected once per run, right before anything is deleted. */
  facts: () => Promise<SystemFacts>
  recycleBin: {
    query: (drive: string) => Promise<{ count: number; size: number }>
    empty: (drive: string) => Promise<{ payloadsFailed: number }>
  }
  /**
   * Cleans these rows in one step run as administrator; null when Windows did not
   * allow it. Absent when this process already has the rights.
   */
  elevate: ((rows: GuidedItem[], confirmed: string[]) => Promise<ItemOutcome[] | null>) | null
  freeSpace: () => Promise<number | null>
  signal?: AbortSignal
  onProgress?: (id: string, done: number) => void
}

const skipped = (id: string, reason: CleanupReason, detail?: string): ItemOutcome => ({
  id,
  outcome: 'skipped',
  reason,
  ...(detail ? { detail } : {}),
  removedBytes: 0
})

// Each open-file lookup starts PowerShell, so a review checks a few rows at once.
const ROWS_AT_ONCE = 4

/** The pre-delete checks on the picked rows. Deletes nothing. */
export async function checkSelection(
  items: GuidedItem[],
  ids: string[],
  facts: SystemFacts,
  signal?: AbortSignal
): Promise<ItemCheck[]> {
  const rows = items.filter((row) => ids.includes(row.id) && row.risk !== 'keep')
  const checks = new Array<ItemCheck>(rows.length)
  let next = 0
  const checkRows = async (): Promise<void> => {
    while (next < rows.length) {
      const at = next++
      const { failures, holds } = await examine(rows[at], facts, signal)
      checks[at] = { id: rows[at].id, failures, holds }
    }
  }
  await Promise.all(Array.from({ length: ROWS_AT_ONCE }, checkRows))
  return checks
}

/**
 * Delete the picked rows of a reviewed list. Every check runs again for each row
 * just before it goes, and nothing outside the list is touched.
 */
export async function cleanUp(
  items: GuidedItem[],
  request: CleanupRequest,
  deps: CleanupDeps
): Promise<CleanupReport> {
  const listed = new Map(items.map((item) => [item.id, item]))
  const picked = [...new Set(request.ids)]
  const freeBefore = await deps.freeSpace()
  const facts = await deps.facts()
  const outcomes = new Map<string, ItemOutcome>()
  const forAdmin: GuidedItem[] = []

  for (const id of picked) {
    const item = listed.get(id)
    if (deps.signal?.aborted) outcomes.set(id, skipped(id, 'cancelled'))
    else if (!item) outcomes.set(id, skipped(id, 'not-listed'))
    else if (item.risk === 'keep') outcomes.set(id, skipped(id, 'information-only'))
    else if (!item.complete) outcomes.set(id, skipped(id, 'unreadable'))
    else if (item.category === 'recycle-bin') {
      outcomes.set(id, await emptyBin(item, request.dryRun, deps))
      deps.onProgress?.(id, outcomes.size)
    } else {
      // Administrator rows are checked here too: this process sees the user's own
      // settings, which the elevated one may not.
      const refused = await refusal(item, request.confirmed, facts)
      if (refused) outcomes.set(id, refused)
      else if (request.dryRun) outcomes.set(id, { id, outcome: 'would-remove', removedBytes: 0 })
      else if (item.needsAdmin && deps.elevate) forAdmin.push(item)
      else outcomes.set(id, await removeRow(item))
      if (outcomes.has(id)) deps.onProgress?.(id, outcomes.size)
    }
  }

  if (forAdmin.length > 0 && deps.elevate) {
    const done = deps.signal?.aborted ? [] : await deps.elevate(forAdmin, request.confirmed)
    for (const { id } of forAdmin) {
      const outcome = done?.find((entry) => entry.id === id)
      const missed = deps.signal?.aborted ? 'cancelled' : 'needs-admin'
      outcomes.set(id, outcome ?? skipped(id, done ? 'changed' : missed))
    }
  }

  const ordered = picked.map((id) => outcomes.get(id) as ItemOutcome)
  return {
    dryRun: request.dryRun,
    outcomes: ordered,
    freeBefore,
    freeAfter: await deps.freeSpace(),
    stillReclaimable: stillReclaimable(items, ordered)
  }
}

/** A row's own path and any that go with it, checked as one. */
async function examine(
  item: GuidedItem,
  facts: SystemFacts,
  signal?: AbortSignal
): Promise<{ failures: CheckFailure[]; holds: SecretKind[]; size: number; lastChanged: number }> {
  const found = {
    failures: [] as CheckFailure[],
    holds: [] as SecretKind[],
    size: 0,
    lastChanged: 0
  }
  // The Recycle Bin is Windows' own folder, emptied its own way.
  if (item.category === 'recycle-bin') return found
  const holds = new Set<SecretKind>()
  for (const path of [item.path, ...(item.also ?? [])]) {
    const report = await checkItem({ path, rebuildableCache: item.rebuildableCache }, facts, signal)
    found.failures.push(...report.failures)
    report.holds.forEach((kind) => holds.add(kind))
    found.size += report.size
    found.lastChanged = Math.max(found.lastChanged, report.lastChanged)
  }
  found.holds = [...holds].sort()
  return found
}

/** Why a row must stay, or null when it may go. */
async function refusal(
  item: GuidedItem,
  confirmed: string[],
  facts: SystemFacts
): Promise<ItemOutcome | null> {
  const found = await examine(item, facts)
  const [failure] = found.failures
  if (failure) return skipped(item.id, failure.check, failure.detail)
  if (found.holds.length > 0 && !confirmed.includes(item.id)) {
    return skipped(item.id, 'needs-confirmation', found.holds.join(', '))
  }
  // A cache that rebuilds itself changes all the time; anything else was reviewed as it was.
  const changed = found.size !== item.size || found.lastChanged > item.lastChanged
  return changed && !item.rebuildableCache ? skipped(item.id, 'changed') : null
}

async function removeRow(item: GuidedItem): Promise<ItemOutcome> {
  let removedBytes = 0
  let locked = false
  let left = 0
  let movedTo: string | undefined
  for (const path of [item.path, ...(item.also ?? [])]) {
    const removal = await removeTree(path)
    removedBytes += removal.removedBytes
    locked ||= removal.locked
    left += removal.left.length
    movedTo ??= removal.movedTo
  }
  if (left === 0) return { id: item.id, outcome: 'removed', removedBytes }
  return {
    id: item.id,
    outcome: removedBytes > 0 ? 'partial' : 'failed',
    reason: locked ? 'locked' : 'could-not-delete',
    ...(movedTo ? { detail: movedTo } : {}),
    removedBytes
  }
}

async function emptyBin(
  item: GuidedItem,
  dryRun: boolean,
  deps: CleanupDeps
): Promise<ItemOutcome> {
  const drive = item.name.charAt(0)
  const before = await deps.recycleBin.query(drive)
  // Anything binned since the review has not been seen by the user.
  if (before.size > item.size) return skipped(item.id, 'changed')
  if (dryRun) return { id: item.id, outcome: 'would-remove', removedBytes: 0 }
  const { payloadsFailed } = await deps.recycleBin.empty(drive)
  const after = await deps.recycleBin.query(drive)
  const removedBytes = Math.max(0, before.size - after.size)
  if (payloadsFailed === 0) return { id: item.id, outcome: 'removed', removedBytes }
  return {
    id: item.id,
    outcome: removedBytes > 0 ? 'partial' : 'failed',
    reason: 'could-not-delete',
    removedBytes
  }
}

function stillReclaimable(
  items: GuidedItem[],
  outcomes: ItemOutcome[]
): CleanupReport['stillReclaimable'] {
  const totals = { notPicked: 0, needsAdmin: 0, inUse: 0, other: 0 }
  for (const item of items) {
    if (item.risk === 'keep') continue
    const outcome = outcomes.find((entry) => entry.id === item.id)
    if (!outcome) totals.notPicked += item.size
    else if (outcome.outcome !== 'removed' && outcome.outcome !== 'would-remove') {
      const rest = Math.max(0, item.size - outcome.removedBytes)
      if (outcome.reason === 'needs-admin') totals.needsAdmin += rest
      else if (outcome.reason === 'in-use' || outcome.reason === 'locked') totals.inUse += rest
      else totals.other += rest
    }
  }
  return totals
}
