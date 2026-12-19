import { create } from 'zustand'
import type {
  DiskNode,
  DriveInfo,
  FileTypeInfo,
  DiskRepairProgress,
  DiskRepairResult,
  DiskTrashResult
} from '@shared/types'

interface DiskState {
  drives: DriveInfo[]
  drivesLoading: boolean
  loadDrives: () => Promise<void>
  /** Analyze the selected drive, or one folder. */
  analyze: (folder?: string) => Promise<void>
  /** A folder asked for from File Explorer, until its analysis starts. */
  folderRequest: string | null
  /** The folder being analyzed, when it is not a whole drive. */
  analyzingFolder: string | null
  requestFolder: (folder: string) => void
  openFolder: (node: DiskNode) => Promise<void>
  trash: (node: DiskNode) => Promise<DiskTrashResult>
  scanFileTypes: () => Promise<void>
  selectedDrive: string
  data: DiskNode | null
  analyzing: boolean
  breadcrumb: DiskNode[]
  error: string | null
  fileTypes: FileTypeInfo[]
  fileTypesLoading: boolean

  // Disk repair state
  repairRunning: boolean
  repairProgress: DiskRepairProgress | null
  sfcResult: DiskRepairResult | null
  dismResult: DiskRepairResult | null
  chkdskResult: DiskRepairResult | null

  setDrives: (drives: DriveInfo[]) => void
  setSelectedDrive: (drive: string) => void
  setData: (data: DiskNode | null) => void
  setAnalyzing: (analyzing: boolean) => void
  setBreadcrumb: (breadcrumb: DiskNode[]) => void
  pushBreadcrumb: (node: DiskNode) => void
  sliceBreadcrumb: (toIndex: number) => void
  setError: (error: string | null) => void
  setFileTypes: (fileTypes: FileTypeInfo[]) => void
  setFileTypesLoading: (loading: boolean) => void
  setRepairRunning: (running: boolean) => void
  setRepairProgress: (progress: DiskRepairProgress | null) => void
  setSfcResult: (result: DiskRepairResult | null) => void
  setDismResult: (result: DiskRepairResult | null) => void
  setChkdskResult: (result: DiskRepairResult | null) => void
  reset: () => void
}

const isUnder = (path: string, folder: string): boolean =>
  path.startsWith(folder.endsWith('\\') ? folder : folder + '\\')

/** A folder as it is once `removed` has left it or something under it. */
function without(folder: DiskNode, removed: DiskNode): DiskNode {
  if (!isUnder(removed.path, folder.path)) return folder
  return {
    ...folder,
    size: folder.size - removed.size,
    children: folder.children
      ?.filter((child) => child.path !== removed.path)
      .map((child) =>
        isUnder(removed.path, child.path) ? { ...child, size: child.size - removed.size } : child
      )
  }
}

export const useDiskStore = create<DiskState>((set, get) => ({
  drives: [],
  drivesLoading: false,
  loadDrives: async () => {
    if (get().drivesLoading) return
    set({ drivesLoading: true, error: null })
    try {
      const drives = await window.kudu.diskDrives()
      const selectedDrive = drives.some((d) => d.letter === get().selectedDrive)
        ? get().selectedDrive
        : (drives.find((d) => d.isSystem)?.letter ?? drives[0]?.letter ?? get().selectedDrive)
      set({ drives, selectedDrive })
    } finally {
      set({ drivesLoading: false })
    }
  },
  folderRequest: null,
  analyzingFolder: null,
  requestFolder: (folderRequest) => set({ folderRequest }),
  analyze: async (folder) => {
    if (get().analyzing || get().fileTypesLoading || get().drivesLoading) return
    set({ analyzing: true, data: null, breadcrumb: [], error: null, fileTypes: [] })
    set({ analyzingFolder: folder ?? null })
    if (folder) {
      const letter = folder[0].toUpperCase()
      set((s) => ({
        folderRequest: null,
        selectedDrive: s.drives.some((d) => d.letter === letter) ? letter : s.selectedDrive
      }))
    }
    try {
      const data = folder
        ? await window.kudu.diskAnalyzeFolder(folder)
        : await window.kudu.diskAnalyze(get().selectedDrive)
      // The tree holds folders only; the listing adds the files directly in the drive.
      const { items, rest } = await window.kudu.diskChildren(data.path)
      set({ data, breadcrumb: [{ ...data, children: items, rest }] })
    } finally {
      set({ analyzing: false })
    }
  },
  openFolder: async (node) => {
    const from = get().breadcrumb.at(-1)
    const { items, rest } = await window.kudu.diskChildren(node.path)
    // Another click or a new analysis may have changed the view while this was listed.
    if (get().breadcrumb.at(-1) !== from) return
    set((s) => ({ breadcrumb: [...s.breadcrumb, { ...node, children: items, rest }] }))
  },
  trash: async (node) => {
    const result = await window.kudu.diskTrash(node.path)
    if (result.ok) {
      set((s) => ({
        breadcrumb: s.breadcrumb.map((folder) => without(folder, node)),
        fileTypes: []
      }))
    }
    return result
  },
  scanFileTypes: async () => {
    if (get().analyzing || get().fileTypesLoading || get().drivesLoading) return
    set({ fileTypesLoading: true, error: null, fileTypes: [] })
    try {
      const fileTypes = await window.kudu.diskFileTypes(get().selectedDrive)
      set({ fileTypes })
    } finally {
      set({ fileTypesLoading: false })
    }
  },
  selectedDrive: 'C',
  data: null,
  analyzing: false,
  breadcrumb: [],
  error: null,
  fileTypes: [],
  fileTypesLoading: false,
  repairRunning: false,
  repairProgress: null,
  sfcResult: null,
  dismResult: null,
  chkdskResult: null,

  setDrives: (drives) => set({ drives }),
  setSelectedDrive: (selectedDrive) => {
    if (get().analyzing || get().fileTypesLoading || get().drivesLoading) return
    set({ selectedDrive, data: null, breadcrumb: [], fileTypes: [], error: null })
  },
  setData: (data) => set({ data }),
  setAnalyzing: (analyzing) => set({ analyzing }),
  setBreadcrumb: (breadcrumb) => set({ breadcrumb }),
  pushBreadcrumb: (node) => set((s) => ({ breadcrumb: [...s.breadcrumb, node] })),
  sliceBreadcrumb: (toIndex) => set((s) => ({ breadcrumb: s.breadcrumb.slice(0, toIndex + 1) })),
  setError: (error) => set({ error }),
  setFileTypes: (fileTypes) => set({ fileTypes }),
  setFileTypesLoading: (fileTypesLoading) => set({ fileTypesLoading }),
  setRepairRunning: (repairRunning) => set({ repairRunning }),
  setRepairProgress: (repairProgress) => set({ repairProgress }),
  setSfcResult: (sfcResult) => set({ sfcResult }),
  setDismResult: (dismResult) => set({ dismResult }),
  setChkdskResult: (chkdskResult) => set({ chkdskResult }),
  reset: () =>
    set({
      data: null,
      analyzing: false,
      breadcrumb: [],
      error: null,
      fileTypes: [],
      fileTypesLoading: false,
      repairRunning: false,
      repairProgress: null,
      sfcResult: null,
      dismResult: null,
      chkdskResult: null
    })
}))
