import type {
  CleanupReport,
  CleanupRequest,
  GuidedCategory,
  GuidedItem,
  GuidedProgress,
  GuidedScan,
  ItemCheck,
  ScheduledCleanup
} from '../../shared/guided-types'
import type { SystemFacts } from './checks'
import { checkSelection, cleanUp, type CleanupDeps } from './cleanup'

/** What a clean-up needs from the computer it runs on. */
export interface GuidedPc {
  scan: (
    drive: string,
    options: { signal: AbortSignal; onProgress: (path: string) => void }
  ) => Promise<GuidedScan>
  facts: () => Promise<SystemFacts>
  cleanupDeps: (
    drive: string,
    options: { signal: AbortSignal; onProgress: NonNullable<CleanupDeps['onProgress']> }
  ) => CleanupDeps
  record: (items: GuidedItem[], report: CleanupReport) => Promise<void>
}

type Report = (progress: GuidedProgress) => void

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string')

function cleanupRequest(value: unknown): CleanupRequest {
  const request = value as Partial<CleanupRequest> | undefined
  if (
    !request ||
    !isTextList(request.ids) ||
    !isTextList(request.confirmed) ||
    typeof request.dryRun !== 'boolean'
  ) {
    throw new Error('The clean-up request is not valid')
  }
  return { ids: request.ids, confirmed: request.confirmed, dryRun: request.dryRun }
}

/**
 * Holds the reviewed list between the screen's steps. The screen only ever names
 * rows by id, so nothing outside the list can be asked for.
 */
export function createGuidedSession(
  pc: GuidedPc,
  onError: (message: string, error: unknown) => void
) {
  let scanned: { drive: string; items: GuidedItem[] } | null = null
  let running: AbortController | null = null

  async function alone<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (running) throw new Error('Guided Cleanup is already working')
    const controller = new AbortController()
    running = controller
    try {
      return await work(controller.signal)
    } finally {
      running = null
    }
  }

  const reviewed = (): { drive: string; items: GuidedItem[] } => {
    if (!scanned) throw new Error('Scan first')
    return scanned
  }

  /** Records a finished clean-up and takes what has gone off the reviewed list. */
  const settle = async (items: GuidedItem[], result: CleanupReport): Promise<void> => {
    try {
      await pc.record(items, result)
    } catch (error) {
      onError('Guided Cleanup could not be added to the history:', error)
    }
    // What has gone, wholly or in part, is no longer what was reviewed.
    const gone = new Set(
      result.outcomes
        .filter((o) => o.outcome === 'removed' || o.outcome === 'partial')
        .map((o) => o.id)
    )
    if (scanned) scanned.items = scanned.items.filter((item) => !gone.has(item.id))
  }

  return {
    isBusy: (): boolean => running !== null,

    /**
     * A run nobody is watching. It deletes only rows of approved kinds that are rated safe
     * and need no administrator, and agrees to no loss of passwords, bookmarks or keys.
     */
    async scheduled(
      drive: string,
      approved: GuidedCategory[],
      mayDelete: () => Promise<boolean>
    ): Promise<ScheduledCleanup> {
      return alone(async (signal) => {
        const quiet = (): void => {}
        const { items } = await pc.scan(drive, { signal, onProgress: quiet })
        const listed = items.filter((item) => item.risk !== 'keep')
        const picked = listed
          .filter((item) => approved.includes(item.category))
          .filter((item) => item.risk === 'safe' && !item.needsAdmin)
          .map((item) => item.id)
        const run: ScheduledCleanup = {
          found: listed.length,
          size: listed.reduce((sum, item) => sum + item.size, 0),
          picked: picked.length,
          removed: 0,
          freedBytes: 0
        }
        if (picked.length === 0 || !(await mayDelete())) return run

        const result = await cleanUp(
          items,
          { ids: picked, confirmed: [], dryRun: false },
          { ...pc.cleanupDeps(drive, { signal, onProgress: quiet }), elevate: null }
        )
        await settle(items, result)
        for (const { outcome, removedBytes } of result.outcomes) {
          if (outcome === 'removed') run.removed++
          run.freedBytes += removedBytes
        }
        return run
      })
    },

    /** Null when the scan was cancelled. */
    async scan(drive: unknown, report: Report): Promise<GuidedScan | null> {
      if (typeof drive !== 'string' || !/^[a-z]$/i.test(drive)) {
        throw new Error('Choose a drive by its letter')
      }
      return alone(async (signal) => {
        scanned = null
        try {
          const scan = await pc.scan(drive.toUpperCase(), {
            signal,
            onProgress: (path) => report({ stage: 'scan', path })
          })
          scanned = { drive: drive.toUpperCase(), items: scan.items }
          return scan
        } catch (error) {
          if (signal.aborted) return null
          throw error
        }
      })
    },

    /** Null when cancelled. Deletes nothing. */
    async check(ids: unknown): Promise<ItemCheck[] | null> {
      if (!isTextList(ids)) throw new Error('The selection is not valid')
      const { items } = reviewed()
      return alone(async (signal) => {
        try {
          const checks = await checkSelection(items, ids, await pc.facts(), signal)
          return signal.aborted ? null : checks
        } catch (error) {
          if (signal.aborted) return null
          throw error
        }
      })
    },

    async clean(request: unknown, report: Report): Promise<CleanupReport> {
      const valid = cleanupRequest(request)
      const list = reviewed()
      return alone(async (signal) => {
        const total = new Set(valid.ids).size
        const result = await cleanUp(
          list.items,
          valid,
          pc.cleanupDeps(list.drive, {
            signal,
            onProgress: (_id, done) => report({ stage: 'clean', done, total })
          })
        )
        await settle(list.items, result)
        return result
      })
    },

    cancel(): void {
      running?.abort()
    }
  }
}
