import type { Dirent, Stats } from 'fs'
import { basename, join } from 'path'
import type { SecretKind } from '../../shared/guided-types'
import { isExcluded } from '../services/file-utils'
import { isLink } from '../services/links'
import { disk } from './disk'

export interface TreeReport {
  size: number
  lastChanged: number
  /** The first link found; links are never followed. */
  link?: string
  /** The first file or folder of each kind found. */
  unsaved?: string
  database?: string
  document?: string
  excluded?: string
  unreadable?: string
  secrets: Set<SecretKind>
  /** A bounded sample to ask Windows about, programs and databases first. */
  lockCandidates: string[]
}

const UNSAVED_FOLDER = /^(autorecover|unsaved ?files|unsaved|autosaves?|backups)$/i
const UNSAVED_FILE = /^~\$|\.(asd|wbk|xar|swp|swo|autosave|recover)$/i
const DATABASE =
  /\.(db|db3|sqlite|sqlite3|mdb|accdb|mdf|ldf|ndf|ibd|myd|myi|edb|realm|ldb)$|-(wal|shm|journal)$|^(ibdata\d+|pg_version)$/i
// Office documents and camera originals: kinds no program ships as its own parts.
const DOCUMENT =
  /\.(doc|docx|docm|xls|xlsx|xlsm|ppt|pptx|odt|ods|odp|psd|cr2|cr3|nef|arw|dng|heic)$/i
const SECRETS: Array<[SecretKind, RegExp]> = [
  [
    'saved passwords',
    /^(login data( for account)?|logins\.json|key[34]\.db|signons\.sqlite)$|\.(kdbx|kdb)$/i
  ],
  ['bookmarks', /^(bookmarks|places\.sqlite)(\.bak)?$/i],
  [
    'keys',
    /^(id_(rsa|dsa|ecdsa|ed25519)|wallet\.dat|secring\.gpg)$|\.(pem|key|pfx|p12|ppk|keystore|jks|ovpn)$/i
  ]
]
const LIKELY_HELD = /\.(exe|dll|sys|pyd|node|jar|lock|log|db|sqlite)$/i
const MAX_LOCK_CANDIDATES = 1000
const BATCH = 64

export async function inspectTree(
  root: string,
  options: { signal?: AbortSignal; excludedPatterns?: string[] } = {}
): Promise<TreeReport> {
  const report: TreeReport = { size: 0, lastChanged: 0, secrets: new Set(), lockCandidates: [] }
  const likely: string[] = []
  const others: string[] = []
  const patterns = options.excludedPatterns ?? []

  const addFile = (path: string, info: Stats): void => {
    const name = basename(path)
    report.size += info.size
    report.lastChanged = Math.max(report.lastChanged, info.mtimeMs)
    if (UNSAVED_FILE.test(name)) report.unsaved ??= path
    if (DOCUMENT.test(name)) report.document ??= path
    const secret = SECRETS.find(([, pattern]) => pattern.test(name))
    // A password or bookmark store is its own, stronger question to the user.
    if (secret) report.secrets.add(secret[0])
    else if (DATABASE.test(name)) report.database ??= path
    if (patterns.length && isExcluded(path, patterns)) report.excluded ??= path
    const bucket = LIKELY_HELD.test(name) ? likely : others
    if (bucket.length < MAX_LOCK_CANDIDATES) bucket.push(path)
  }

  /** `linked` is what the folder's listing says, which lstat alone can miss. */
  const inspect = async (path: string, folders: string[], linked: boolean): Promise<void> => {
    try {
      const info = await disk.lstat(path)
      if (linked || info.isSymbolicLink()) report.link ??= path
      else if (info.isDirectory()) folders.push(path)
      else addFile(path, info)
    } catch {
      report.unreadable ??= path
    }
  }

  const queue: string[] = []
  try {
    await inspect(root, queue, await isLink(root))
  } catch {
    report.unreadable = root
  }
  for (let index = 0; index < queue.length; index++) {
    options.signal?.throwIfAborted()
    const folder = queue[index]
    let entries: Dirent[]
    try {
      entries = await disk.readdir(folder, { withFileTypes: true })
    } catch {
      report.unreadable ??= folder
      continue
    }
    for (let start = 0; start < entries.length; start += BATCH) {
      const found: string[] = []
      await Promise.all(
        entries
          .slice(start, start + BATCH)
          .map((entry) => inspect(join(folder, entry.name), found, entry.isSymbolicLink()))
      )
      for (const child of found) {
        if (UNSAVED_FOLDER.test(basename(child))) report.unsaved ??= child
        queue.push(child)
      }
    }
  }

  report.lockCandidates = [...likely, ...others].slice(0, MAX_LOCK_CANDIDATES)
  return report
}
