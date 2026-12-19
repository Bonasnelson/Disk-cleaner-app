import { mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GuidedItem } from '../../shared/guided-types'

const state = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { isPackaged: true, getPath: () => state.root } }))
vi.mock('../services/settings-store', () => ({
  getSettings: () => ({ cleaner: { keepDeletionLog: false } })
}))
import { getCleanupReceipts, getCleanupReceipt } from '../services/cleanup-receipts'
import { recordCleanup } from './receipt'

const row = (id: string, category: GuidedItem['category'], size: number): GuidedItem => ({
  id,
  path: id,
  name: 'My private session',
  category,
  kind: 'test',
  risk: 'safe',
  size,
  lastChanged: 1,
  needsAdmin: false,
  rebuildableCache: false,
  complete: true
})

describe('recording a clean-up', () => {
  beforeEach(async () => {
    state.root = await mkdtemp(join(tmpdir(), 'tidy-receipt-'))
  })

  afterEach(async () => {
    await rm(state.root, { recursive: true, force: true })
  })

  const items = [
    row('c:\\users\\alice\\one', 'caches', 10),
    row('c:\\users\\alice\\two', 'updates', 20),
    row('c:\\users\\alice\\three', 'caches', 30)
  ]
  const report = (dryRun: boolean) => ({
    dryRun,
    outcomes: [
      { id: items[0].id, outcome: 'removed' as const, removedBytes: 10 },
      { id: items[1].id, outcome: 'skipped' as const, reason: 'changed' as const, removedBytes: 0 },
      { id: items[2].id, outcome: 'partial' as const, reason: 'locked' as const, removedBytes: 5 }
    ],
    freeBefore: 0,
    freeAfter: 15,
    stillReclaimable: { notPicked: 0, needsAdmin: 0, inUse: 25, other: 20 }
  })

  it('counts what went and what stayed, without names or paths', async () => {
    await recordCleanup(items, report(false))

    const [summary] = await getCleanupReceipts()
    expect([summary.deleted, summary.skipped, summary.failed, summary.removedBytes]).toEqual([
      1, 1, 1, 15
    ])
    const stored = JSON.stringify(await getCleanupReceipt(summary.id))
    expect(stored).toContain('path-changed')
    expect(stored).not.toContain('alice')
    expect(stored).not.toContain('private session')
  })

  it('keeps no record of a dry run', async () => {
    await recordCleanup(items, report(true))

    expect(await getCleanupReceipts()).toEqual([])
  })
})
