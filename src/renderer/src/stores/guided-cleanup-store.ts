import { create } from 'zustand'
import type {
  CleanupReport,
  GuidedItem,
  GuidedProgress,
  GuidedScan,
  ItemCheck
} from '@shared/guided-types'

export type GuidedPhase =
  | 'idle'
  | 'scanning'
  | 'review'
  | 'checking'
  | 'confirm'
  | 'cleaning'
  | 'report'

interface GuidedCleanupState {
  phase: GuidedPhase
  drive: string
  scan: GuidedScan | null
  selected: Set<string>
  /** The pre-delete checks of the current selection; null once it changes. */
  checks: ItemCheck[] | null
  /** Rows holding passwords, bookmarks or keys the user agreed to lose. */
  confirmed: Set<string>
  dryRun: boolean
  progress: GuidedProgress | null
  report: CleanupReport | null
  /** The rows of the list the report is about, including those now gone. */
  reported: GuidedItem[]
  error: 'scan' | 'check' | 'clean' | null

  setDrive: (drive: string) => void
  setDryRun: (dryRun: boolean) => void
  runScan: () => Promise<void>
  toggle: (id: string) => void
  selectAllSafe: () => void
  selectNone: () => void
  review: () => Promise<void>
  confirm: (id: string) => void
  back: () => void
  clean: () => Promise<void>
  /** Check again what was skipped because a program had it open. */
  retry: () => Promise<void>
  cancel: () => Promise<void>
}

const untouched = {
  selected: new Set<string>(),
  checks: null,
  confirmed: new Set<string>(),
  report: null,
  reported: [],
  progress: null,
  error: null
}

/** Ids in the report worth trying again once the program using them is closed. */
export const retryable = (report: CleanupReport | null): string[] =>
  (report?.dryRun ? [] : (report?.outcomes ?? []))
    .filter(
      (o) =>
        (o.reason === 'locked' || o.reason === 'in-use') &&
        (o.outcome === 'skipped' || o.outcome === 'failed')
    )
    .map((o) => o.id)

export const useGuidedCleanupStore = create<GuidedCleanupState>((set, get) => {
  const busy = () => ['scanning', 'checking', 'cleaning'].includes(get().phase)

  const listening = async <T>(work: () => Promise<T>): Promise<T> => {
    const stop = window.kudu.onGuidedProgress((progress) => set({ progress }))
    try {
      return await work()
    } finally {
      stop()
      set({ progress: null })
    }
  }

  const select = (selected: Set<string>) => {
    if (get().phase !== 'review') return
    set({ selected, checks: null, confirmed: new Set() })
  }

  return {
    ...untouched,
    phase: 'idle',
    drive: 'C',
    scan: null,
    dryRun: false,

    setDrive: (drive) => {
      if (!busy() && drive !== get().drive) {
        set({ ...untouched, drive, scan: null, phase: 'idle' })
      }
    },
    setDryRun: (dryRun) => set({ dryRun }),

    runScan: async () => {
      if (busy()) return
      set({ ...untouched, scan: null, phase: 'scanning' })
      try {
        const scan = await listening(() => window.kudu.guidedScan(get().drive))
        set({ scan, phase: scan ? 'review' : 'idle' })
      } catch {
        set({ phase: 'idle', error: 'scan' })
      }
    },

    toggle: (id) => {
      const item = get().scan?.items.find((row) => row.id === id)
      if (!item || item.risk === 'keep') return
      const selected = new Set(get().selected)
      if (!selected.delete(id)) selected.add(id)
      select(selected)
    },
    selectAllSafe: () => {
      const safe = get().scan?.items.filter((row) => row.risk === 'safe') ?? []
      select(new Set([...get().selected, ...safe.map((row) => row.id)]))
    },
    selectNone: () => select(new Set()),

    review: async () => {
      const { scan, selected, phase } = get()
      if (phase !== 'review' || !scan || selected.size === 0) return
      set({ phase: 'checking', error: null, checks: null, confirmed: new Set() })
      try {
        const ids = scan.items.filter((row) => selected.has(row.id)).map((row) => row.id)
        const checks = await window.kudu.guidedCheck(ids)
        set({ checks, phase: checks ? 'confirm' : 'review' })
      } catch {
        set({ phase: 'review', error: 'check' })
      }
    },

    confirm: (id) => {
      const holds = get().checks?.find((check) => check.id === id)?.holds.length
      if (get().phase !== 'confirm' || !holds) return
      const confirmed = new Set(get().confirmed)
      if (!confirmed.delete(id)) confirmed.add(id)
      set({ confirmed })
    },

    back: () => {
      const { phase } = get()
      if (phase === 'confirm') set({ phase: 'review' })
      else if (phase === 'report') set({ phase: 'review', report: null, reported: [] })
    },

    clean: async () => {
      const { phase, scan, checks, confirmed, dryRun } = get()
      if (phase !== 'confirm' || !scan || !checks) return
      set({ phase: 'cleaning', error: null })
      try {
        const report = await listening(() =>
          window.kudu.guidedClean({
            ids: checks.map((check) => check.id),
            confirmed: [...confirmed],
            dryRun
          })
        )
        const gone = new Set(
          report.outcomes
            .filter((o) => o.outcome === 'removed' || o.outcome === 'partial')
            .map((o) => o.id)
        )
        set({
          phase: 'report',
          report,
          reported: scan.items,
          scan: { ...scan, items: scan.items.filter((row) => !gone.has(row.id)) },
          // A trial run removed nothing, so the picks stay for the real one.
          selected: report.dryRun ? get().selected : new Set(),
          checks: null,
          confirmed: new Set()
        })
      } catch {
        set({ ...untouched, scan: null, phase: 'idle', error: 'clean' })
      }
    },

    retry: async () => {
      const ids = retryable(get().report)
      if (get().phase !== 'report' || ids.length === 0) return
      set({ phase: 'review', report: null, reported: [], selected: new Set(ids) })
      await get().review()
    },

    cancel: async () => {
      await window.kudu.guidedCancel()
    }
  }
})
