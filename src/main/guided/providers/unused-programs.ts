import { readdir, stat } from 'fs/promises'
import { join, win32 } from 'path'
import type { GuidedItem } from '../../../shared/guided-types'
import type { InstalledProgram } from '../../../shared/types'
import { inspectTree } from '../inspect-tree'
import { isWithin } from '../protected-paths'
import { onDrive } from './measure'

export interface UnusedProgramOptions {
  programs: Array<
    Pick<
      InstalledProgram,
      'id' | 'displayName' | 'estimatedSize' | 'installDate' | 'installLocation' | 'displayIcon'
    >
  >
  env: NodeJS.ProcessEnv
  drive: string
  now: number
  signal?: AbortSignal
  onProgress?: (path: string) => void
}

const LARGE = 1024 ** 3
const LONG_AGO = 180 * 24 * 60 * 60 * 1000

/**
 * Large programs that have not been updated for months. Shown so the user can
 * uninstall them through Windows; their folders are never deleted from here.
 */
export async function unusedPrograms(options: UnusedProgramOptions): Promise<GuidedItem[]> {
  const items: GuidedItem[] = []
  const systemDrive = options.env.SystemDrive ?? 'C:'
  const folders = options.programs.map(recordedFolder)
  for (const [index, program] of options.programs.entries()) {
    options.signal?.throwIfAborted()
    const folder = folders[index]
    // A folder another program is also in would be counted for both.
    const own =
      folder &&
      couldBeOneProgram(folder, options.env) &&
      !folders.some((other, at) => at !== index && other && isWithin(other, folder))
        ? folder
        : ''
    const location = unquoted(program.installLocation)
    if (!onDrive(location || own || systemDrive, options.drive)) continue
    const changed = Math.max(dateOf(program.installDate), await folderChanged(location || own))
    if (!changed || options.now - changed < LONG_AGO) continue
    if (own) options.onProgress?.(own)
    const measured = own ? await measure(own, program.estimatedSize, options.signal) : null
    const size = measured?.size ?? program.estimatedSize
    if (size < LARGE) continue
    items.push({
      id: `program:${program.id}`,
      path: location || own,
      name: program.displayName,
      category: 'programs',
      kind: 'unused-program',
      risk: 'keep',
      size,
      lastChanged: changed,
      needsAdmin: false,
      rebuildableCache: false,
      complete: measured?.complete ?? true,
      ...(measured ? {} : { sizeEstimated: true })
    })
  }
  return items
}

const unquoted = (path: string): string => path.replace(/^"|"$/g, '')

/** The folder a program says it is in: its install folder, else its icon's. */
function recordedFolder(program: UnusedProgramOptions['programs'][number]): string {
  const icon = unquoted(program.displayIcon.replace(/,\s*-?\d+$/, ''))
  const location = unquoted(program.installLocation)
  const folder = location || (icon && win32.dirname(icon))
  // Relative and network paths are not measured.
  return /^[a-z]:[\\/]/i.test(folder) ? win32.normalize(folder) : ''
}

/** False for folders that Windows or many programs share. */
function couldBeOneProgram(folder: string, env: NodeJS.ProcessEnv): boolean {
  const programFiles = [env.ProgramFiles, env['ProgramFiles(x86)']].flatMap((path) => path || [])
  // Nothing inside these belongs to one program either.
  const windows = [
    env.SystemRoot || 'C:\\Windows',
    join(env.ProgramData || 'C:\\ProgramData', 'Package Cache'),
    ...programFiles.map((path) => join(path, 'Common Files'))
  ]
  const profile = env.USERPROFILE
  const inProfile = ['AppData/LocalLow', 'Desktop', 'Documents', 'Downloads', 'Music', 'Pictures']
  const shared = [
    ...windows,
    ...programFiles,
    env.APPDATA,
    env.LOCALAPPDATA,
    env.TEMP,
    profile,
    ...(profile ? [...inProfile, 'Videos'].map((name) => join(profile, name)) : [])
  ]
  return (
    !/^[a-z]:[\\/]*$/i.test(folder) &&
    !windows.some((path) => isWithin(folder, path)) &&
    // Being a shared folder, or holding one.
    !shared.some((path) => path && isWithin(path, folder))
  )
}

/** What the folder takes now, or null to keep the figure Windows records. */
async function measure(folder: string, estimate: number, signal?: AbortSignal) {
  const tree = await inspectTree(folder, { signal })
  if (tree.link === folder) return null
  // Part of a folder can be smaller than the whole program is.
  if (tree.unreadable && tree.size <= estimate) return null
  return { size: tree.size, complete: !tree.unreadable }
}

/** The uninstall key records `YYYYMMDD`. */
function dateOf(installDate: string): number {
  const match = installDate.match(/^(\d{4})(\d{2})(\d{2})$/)
  return match ? new Date(+match[1], +match[2] - 1, +match[3]).getTime() : 0
}

/** The newest change to the folder or anything directly in it; 0 if unknown. */
async function folderChanged(folder: string): Promise<number> {
  if (!folder) return 0
  try {
    const paths = [folder, ...(await readdir(folder)).map((name) => join(folder, name))]
    const times = await Promise.all(
      paths.map((path) =>
        stat(path).then(
          (info) => info.mtimeMs,
          () => 0
        )
      )
    )
    return times.reduce((newest, time) => Math.max(newest, time), 0)
  } catch {
    return 0
  }
}
