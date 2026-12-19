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

export type SecretKind = 'bookmarks' | 'keys' | 'saved passwords'

export type CheckId =
  | 'protected'
  | 'link'
  | 'in-use'
  | 'locked'
  | 'referenced'
  | 'unsaved-work'
  | 'database'
  | 'documents'
  | 'excluded'
  | 'unreadable'
  | 'not-checked'

export interface CheckFailure {
  check: CheckId
  detail: string
}

/** The pre-delete checks on one picked row, shown before the user confirms. */
export interface ItemCheck {
  id: string
  failures: CheckFailure[]
  /** What would be lost for good; each such row is confirmed on its own. */
  holds: SecretKind[]
}

export interface CleanupRequest {
  ids: string[]
  /** Rows whose saved passwords, bookmarks or keys the user agreed to lose. */
  confirmed: string[]
  /** Run every check and report, but delete nothing. */
  dryRun: boolean
}

export type CleanupReason =
  | CheckId
  | 'not-listed'
  | 'information-only'
  | 'needs-confirmation'
  | 'changed'
  | 'needs-admin'
  | 'could-not-delete'
  | 'cancelled'

export interface ItemOutcome {
  id: string
  outcome: 'removed' | 'would-remove' | 'partial' | 'skipped' | 'failed'
  reason?: CleanupReason
  /** The program, setting or file behind the reason. */
  detail?: string
  removedBytes: number
}

export interface GuidedProgress {
  stage: 'scan' | 'clean'
  /** The folder being looked at. */
  path?: string
  done?: number
  total?: number
}

export interface CleanupReport {
  dryRun: boolean
  outcomes: ItemOutcome[]
  /** Null when Windows would not say. */
  freeBefore: number | null
  freeAfter: number | null
  /** Bytes still listed, by what it would take to free them. */
  stillReclaimable: { notPicked: number; needsAdmin: number; inUse: number; other: number }
}
