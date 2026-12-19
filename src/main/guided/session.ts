import type {
  CleanupReport,
  CleanupRequest,
  GuidedItem,
  GuidedProgress,
  GuidedScan,
  ItemCheck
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

  return {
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
        const checks = await checkSelection(items, ids, await pc.facts(), signal)
        return signal.aborted ? null : checks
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
        try {
          await pc.record(list.items, result)
        } catch (error) {
          onError('Guided Cleanup could not be added to the history:', error)
        }
        // What has gone, wholly or in part, is no longer what was reviewed.
        const gone = new Set(
          result.outcomes
            .filter((o) => o.outcome === 'removed' || o.outcome === 'partial')
            .map((o) => o.id)
        )
        list.items = list.items.filter((item) => !gone.has(item.id))
        return result
      })
    },

    cancel(): void {
      running?.abort()
    }
  }
}
