import { create } from 'zustand'
import type {
  LargeFileScanResult,
  LargeFileScanProgress,
  LargeFileDeleteMode,
  LargeFileDeleteResult,
  LargeFileEntry
} from '@shared/types'

export interface LargeFileFilter {
  /** Part of a file name; empty shows every name. */
  name: string
  /** An extension such as `.mp4`; empty shows every type. */
  type: string
  oldOnly: boolean
}

const NO_FILTER: LargeFileFilter = { name: '', type: '', oldOnly: false }
const ONE_YEAR_MS = 365 * 86_400_000

export function visibleFiles(
  files: LargeFileEntry[],
  filter: LargeFileFilter,
  now: number
): LargeFileEntry[] {
  const name = filter.name.trim().toLowerCase()
  return files.filter(
    (file) =>
      file.name.toLowerCase().includes(name) &&
      (!filter.type || file.extension === filter.type) &&
      (!filter.oldOnly || now - file.lastModified > ONE_YEAR_MS)
  )
}

interface LargeFileState {
  directory: string | null
  minFileSize: number
  maxDepth: number
  excludePatterns: string[]

  status: 'idle' | 'scanning' | 'complete' | 'deleting'
  progress: LargeFileScanProgress | null
  result: LargeFileScanResult | null

  /** Only ever files the filter shows, so nothing hidden can be deleted. */
  selectedPaths: Set<string>
  filter: LargeFileFilter
  deleteMode: LargeFileDeleteMode
  deleteResult: LargeFileDeleteResult | null

  setDirectory: (dir: string | null) => void
  setMinFileSize: (size: number) => void
  setMaxDepth: (depth: number) => void
  setExcludePatterns: (patterns: string[]) => void
  setStatus: (status: LargeFileState['status']) => void
  setProgress: (progress: LargeFileScanProgress | null) => void
  setResult: (result: LargeFileScanResult | null) => void
  setDeleteMode: (mode: LargeFileDeleteMode) => void
  setDeleteResult: (result: LargeFileDeleteResult | null) => void
  setFilter: (patch: Partial<LargeFileFilter>) => void
  togglePath: (path: string) => void
  selectAll: () => void
  deselectAll: () => void
  removeDeletedFiles: (deletedPaths: Set<string>) => void
  reset: () => void
}

export const useLargeFileStore = create<LargeFileState>((set, get) => ({
  directory: null,
  minFileSize: 104_857_600, // 100 MB default
  maxDepth: 20,
  excludePatterns: ['node_modules', '.git', '$Recycle.Bin'],

  status: 'idle',
  progress: null,
  result: null,

  selectedPaths: new Set(),
  filter: NO_FILTER,
  deleteMode: 'recycle',
  deleteResult: null,

  setDirectory: (directory) => set({ directory }),
  setMinFileSize: (minFileSize) => set({ minFileSize }),
  setMaxDepth: (maxDepth) => set({ maxDepth }),
  setExcludePatterns: (excludePatterns) => set({ excludePatterns }),
  setStatus: (status) => set({ status }),
  setProgress: (progress) => set({ progress }),
  setResult: (result) => set({ result }),
  setDeleteMode: (deleteMode) => set({ deleteMode }),
  setDeleteResult: (deleteResult) => set({ deleteResult }),
  setFilter: (patch) =>
    set((s) => {
      const filter = { ...s.filter, ...patch }
      const shown = visibleFiles(s.result?.files ?? [], filter, Date.now())
      const selected = shown.map((f) => f.path).filter((path) => s.selectedPaths.has(path))
      return { filter, selectedPaths: new Set(selected) }
    }),
  togglePath: (path) =>
    set((s) => {
      const next = new Set(s.selectedPaths)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return { selectedPaths: next }
    }),
  selectAll: () => {
    const result = get().result
    if (!result) return
    const shown = visibleFiles(result.files, get().filter, Date.now())
    const selected = new Set(shown.map((file) => file.path))
    set({ selectedPaths: selected })
  },
  deselectAll: () => set({ selectedPaths: new Set() }),
  removeDeletedFiles: (deletedPaths) => {
    const result = get().result
    if (!result) return
    const files = result.files.filter((f) => !deletedPaths.has(f.path))
    const nextSelected = new Set<string>()
    for (const p of get().selectedPaths) {
      if (!deletedPaths.has(p)) nextSelected.add(p)
    }
    // A type with no file left is no longer offered in the list of types, which would then
    // read "All types" while still filtering.
    const { filter } = get()
    const typeGone = !files.some((f) => f.extension === filter.type)
    set({
      result: { ...result, files },
      selectedPaths: nextSelected,
      filter: typeGone ? { ...filter, type: '' } : filter
    })
  },
  reset: () =>
    set({
      status: 'idle',
      progress: null,
      result: null,
      selectedPaths: new Set(),
      filter: NO_FILTER,
      deleteResult: null
    })
}))
