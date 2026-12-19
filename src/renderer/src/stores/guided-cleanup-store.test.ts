import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CleanupReport, GuidedItem, GuidedScan } from '@shared/guided-types'
import { useGuidedCleanupStore as store } from './guided-cleanup-store'

const row = (id: string, risk: GuidedItem['risk'], size = 10): GuidedItem => ({
  id,
  path: `C:\\made-up\\${id}`,
  name: id,
  category: 'caches',
  kind: 'code-index',
  risk,
  size,
  lastChanged: 0,
  needsAdmin: false,
  rebuildableCache: false,
  complete: true
})

const scanResult: GuidedScan = {
  items: [row('cache', 'safe'), row('leftover', 'check'), row('runtime', 'keep'), row('log', 'safe')],
  warnings: [],
  unavailable: []
}

const reportOf = (outcomes: CleanupReport['outcomes'], dryRun = false): CleanupReport => ({
  dryRun,
  outcomes,
  freeBefore: 100,
  freeAfter: 120,
  stillReclaimable: { notPicked: 0, needsAdmin: 0, inUse: 0, other: 0 }
})

const api = {
  guidedScan: vi.fn(),
  guidedCheck: vi.fn(),
  guidedClean: vi.fn(),
  guidedCancel: vi.fn(),
  onGuidedProgress: vi.fn()
}

const ids = () => store.getState().scan?.items.map((item) => item.id)
const selected = () => [...store.getState().selected].sort()

beforeEach(() => {
  vi.stubGlobal('window', { kudu: api })
  api.guidedScan.mockReset().mockResolvedValue(structuredClone(scanResult))
  api.guidedCheck
    .mockReset()
    .mockImplementation(async (picked: string[]) =>
      picked.map((id) => ({ id, failures: [], holds: id === 'leftover' ? ['saved passwords'] : [] }))
    )
  api.guidedClean.mockReset()
  api.guidedCancel.mockReset().mockResolvedValue(undefined)
  api.onGuidedProgress.mockReset().mockReturnValue(() => {})
  store.setState(store.getInitialState(), true)
})
afterEach(() => vi.unstubAllGlobals())

describe('picking rows', () => {
  it('selects nothing after a scan, also after a second one', async () => {
    await store.getState().runScan()
    expect(store.getState().phase).toBe('review')
    expect(selected()).toEqual([])

    store.getState().toggle('cache')
    await store.getState().runScan()
    expect(selected()).toEqual([])
  })

  it('does not let an information-only or unknown row be picked', async () => {
    await store.getState().runScan()
    store.getState().toggle('runtime')
    store.getState().toggle('elsewhere')
    expect(selected()).toEqual([])
  })

  it('adds only safe rows with "select all safe" and keeps what was already picked', async () => {
    await store.getState().runScan()
    store.getState().toggle('leftover')
    store.getState().selectAllSafe()
    expect(selected()).toEqual(['cache', 'leftover', 'log'])

    store.getState().selectNone()
    store.getState().selectAllSafe()
    expect(selected()).toEqual(['cache', 'log'])
  })

  it('does not review an empty selection', async () => {
    await store.getState().runScan()
    await store.getState().review()
    expect(api.guidedCheck).not.toHaveBeenCalled()
    expect(store.getState().phase).toBe('review')
  })
})

describe('checking and confirming', () => {
  it('confirms no password folder by itself and sends it unconfirmed', async () => {
    await store.getState().runScan()
    store.getState().toggle('leftover')
    store.getState().selectAllSafe()
    await store.getState().review()
    expect(store.getState().phase).toBe('confirm')
    expect([...store.getState().confirmed]).toEqual([])

    api.guidedClean.mockResolvedValue(reportOf([]))
    await store.getState().clean()
    expect(api.guidedClean).toHaveBeenCalledExactlyOnceWith({
      ids: ['cache', 'leftover', 'log'],
      confirmed: [],
      dryRun: false
    })
  })

  it('confirms only a row that holds something, one at a time', async () => {
    await store.getState().runScan()
    store.getState().toggle('cache')
    store.getState().toggle('leftover')
    await store.getState().review()
    store.getState().confirm('cache')
    store.getState().confirm('leftover')
    expect([...store.getState().confirmed]).toEqual(['leftover'])
    store.getState().confirm('leftover')
    expect([...store.getState().confirmed]).toEqual([])
  })

  it('deletes nothing that was not reviewed', async () => {
    await store.getState().runScan()
    store.getState().toggle('cache')
    await store.getState().clean()
    expect(api.guidedClean).not.toHaveBeenCalled()

    await store.getState().review()
    store.getState().back()
    store.getState().toggle('log')
    await store.getState().clean()
    expect(api.guidedClean).not.toHaveBeenCalled()
    expect(store.getState().checks).toBeNull()
  })

  it('passes the dry-run choice on and keeps the list after a dry run', async () => {
    await store.getState().runScan()
    store.getState().setDryRun(true)
    store.getState().toggle('cache')
    await store.getState().review()
    api.guidedClean.mockResolvedValue(
      reportOf([{ id: 'cache', outcome: 'would-remove', removedBytes: 0 }], true)
    )
    await store.getState().clean()
    expect(api.guidedClean.mock.calls[0][0].dryRun).toBe(true)
    expect(store.getState().phase).toBe('report')
    expect(ids()).toEqual(['cache', 'leftover', 'runtime', 'log'])
    // Back on the list, the picks are still there for the real run.
    store.getState().back()
    expect([...store.getState().selected]).toEqual(['cache'])
  })
})

describe('after cleaning', () => {
  async function cleanWith(picked: string[], outcomes: CleanupReport['outcomes']) {
    await store.getState().runScan()
    picked.forEach((id) => store.getState().toggle(id))
    await store.getState().review()
    api.guidedClean.mockResolvedValue(reportOf(outcomes))
    await store.getState().clean()
  }

  it('drops removed and partly removed rows and keeps the rest', async () => {
    await cleanWith(
      ['cache', 'leftover', 'log'],
      [
        { id: 'cache', outcome: 'removed', removedBytes: 10 },
        { id: 'leftover', outcome: 'skipped', reason: 'needs-confirmation', removedBytes: 0 },
        { id: 'log', outcome: 'partial', reason: 'locked', removedBytes: 5 }
      ]
    )
    expect(ids()).toEqual(['leftover', 'runtime'])
    expect(selected()).toEqual([])
    // The report still names what was removed.
    expect(store.getState().reported.map((item) => item.id)).toEqual([
      'cache',
      'leftover',
      'runtime',
      'log'
    ])
  })

  it('offers to try again only what was in use and is still there', async () => {
    await cleanWith(
      ['cache', 'leftover', 'log'],
      [
        { id: 'cache', outcome: 'skipped', reason: 'in-use', removedBytes: 0 },
        { id: 'leftover', outcome: 'skipped', reason: 'changed', removedBytes: 0 },
        { id: 'log', outcome: 'failed', reason: 'locked', removedBytes: 0 }
      ]
    )
    await store.getState().retry()
    expect(api.guidedCheck).toHaveBeenLastCalledWith(['cache', 'log'])
    expect(store.getState().phase).toBe('confirm')
  })
})

describe('cancelling and failures', () => {
  it('goes back to the start when a scan is cancelled', async () => {
    api.guidedScan.mockResolvedValue(null)
    await store.getState().runScan()
    expect(store.getState()).toMatchObject({ phase: 'idle', scan: null, error: null })
  })

  it('goes back to the list when a check is cancelled', async () => {
    await store.getState().runScan()
    store.getState().toggle('cache')
    api.guidedCheck.mockResolvedValue(null)
    await store.getState().review()
    expect(store.getState()).toMatchObject({ phase: 'review', checks: null })
  })

  it('says so when scanning, checking or cleaning fails', async () => {
    api.guidedScan.mockRejectedValue(new Error('no'))
    await store.getState().runScan()
    expect(store.getState()).toMatchObject({ phase: 'idle', error: 'scan' })

    api.guidedScan.mockResolvedValue(structuredClone(scanResult))
    await store.getState().runScan()
    expect(store.getState().error).toBeNull()
    store.getState().toggle('cache')
    api.guidedCheck.mockRejectedValueOnce(new Error('no'))
    await store.getState().review()
    expect(store.getState()).toMatchObject({ phase: 'review', error: 'check' })

    await store.getState().review()
    api.guidedClean.mockRejectedValue(new Error('no'))
    await store.getState().clean()
    // What was removed is unknown, so the old list cannot be trusted.
    expect(store.getState()).toMatchObject({ phase: 'idle', scan: null, error: 'clean' })
  })

  it('forgets the list when another drive is chosen', async () => {
    await store.getState().runScan()
    store.getState().setDrive('D')
    expect(store.getState()).toMatchObject({ drive: 'D', phase: 'idle', scan: null })
    await store.getState().runScan()
    expect(api.guidedScan).toHaveBeenLastCalledWith('D')
  })

  it('shows the progress that arrives while scanning', async () => {
    let send: (data: unknown) => void = () => {}
    api.onGuidedProgress.mockImplementation((callback) => {
      send = callback
      return () => {}
    })
    api.guidedScan.mockImplementation(async () => {
      send({ stage: 'scan', path: 'C:\\made-up\\folder' })
      expect(store.getState().progress?.path).toBe('C:\\made-up\\folder')
      return null
    })
    await store.getState().runScan()
    expect(api.guidedScan).toHaveBeenCalledOnce()
    expect(store.getState().progress).toBeNull()
  })
})
