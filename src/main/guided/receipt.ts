import { randomUUID } from 'crypto'
import type { CleanupReason, CleanupReport, GuidedItem } from '../../shared/guided-types'
import { createReceipt } from '../services/cleanup-receipts'

const CODES: Partial<Record<CleanupReason, string>> = {
  'in-use': 'in-use',
  locked: 'in-use',
  changed: 'path-changed',
  excluded: 'excluded',
  'needs-admin': 'permission-denied'
}

/** Adds a clean-up to the cleanup history. A dry run removed nothing, so it is not one. */
export async function recordCleanup(items: GuidedItem[], report: CleanupReport): Promise<void> {
  if (report.dryRun) return
  const receipt = createReceipt('local')
  for (const { id, outcome, reason, removedBytes } of report.outcomes) {
    const item = items.find((row) => row.id === id)
    if (!item) continue
    const category = `Guided Cleanup: ${item.category}`
    receipt.add(
      // A row's own id is its path, which the history must not keep unless asked to.
      {
        id: randomUUID(),
        path: item.path,
        category,
        subcategory: category,
        size: item.size,
        selected: true,
        lastModified: item.lastChanged
      },
      outcome === 'removed' ? 'deleted' : outcome === 'skipped' ? 'skipped' : 'failed',
      outcome === 'partial' ? 'partial-removal' : reason ? (CODES[reason] ?? reason) : '',
      outcome !== 'skipped',
      removedBytes
    )
  }
  await receipt.finish()
}
