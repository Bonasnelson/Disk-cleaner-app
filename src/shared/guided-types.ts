export type GuidedCategory =
  | 'updates'
  | 'developer'
  | 'caches'
  | 'installers'
  | 'leftovers'
  | 'ai-sessions'
  | 'recycle-bin'
  | 'programs'
  | 'runtimes'

/** 'keep' is shown for information and cannot be picked. */
export type GuidedRisk = 'safe' | 'check' | 'keep'

export interface GuidedItem {
  /** Stable for the same folder, so a later scan can be matched to an approval. */
  id: string
  path: string
  /** The folder, file, program or game this row is about. */
  name: string
  category: GuidedCategory
  /** Chooses the text that says what this is and what deleting it does. */
  kind: string
  risk: GuidedRisk
  size: number
  lastChanged: number
  needsAdmin: boolean
  /** Database files inside are rebuilt by their program, so they do not block deletion. */
  rebuildableCache: boolean
  /** False when part could not be read, so the size is a minimum. */
  complete: boolean
  /** Other files and folders that belong to this row and go with it. */
  also?: string[]
  /** Project folders that name this runtime. */
  usedBy?: string[]
  /** When this runtime was installed. */
  installed?: number
}

export interface GuidedWarning {
  kind: 'licence-bypass' | 'two-antivirus'
  /** The folders, programs or products concerned. */
  names: string[]
}

export interface GuidedScan {
  items: GuidedItem[]
  warnings: GuidedWarning[]
  /** Parts that could not be worked out, so nothing from them is listed. */
  unavailable: Array<GuidedCategory | 'antivirus'>
}
