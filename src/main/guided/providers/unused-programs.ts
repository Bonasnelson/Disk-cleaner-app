import { readdir, stat } from 'fs/promises'
import { join } from 'path'
import type { GuidedItem } from '../../../shared/guided-types'
import type { InstalledProgram } from '../../../shared/types'
import { onDrive } from './measure'

export interface UnusedProgramOptions {
  programs: Array<
    Pick<
      InstalledProgram,
      'id' | 'displayName' | 'estimatedSize' | 'installDate' | 'installLocation'
    >
  >
  drive: string
  systemDrive: string
  now: number
  signal?: AbortSignal
}

const LARGE = 1024 ** 3
const LONG_AGO = 180 * 24 * 60 * 60 * 1000

/**
 * Large programs that have not been updated for months. Shown so the user can
 * uninstall them through Windows; their folders are never deleted from here.
 */
export async function unusedPrograms(options: UnusedProgramOptions): Promise<GuidedItem[]> {
  const items: GuidedItem[] = []
  for (const program of options.programs) {
    options.signal?.throwIfAborted()
    const location = program.installLocation.replace(/^"|"$/g, '')
    if (program.estimatedSize < LARGE) continue
    if (!onDrive(location || options.systemDrive, options.drive)) continue
    const changed = Math.max(dateOf(program.installDate), await folderChanged(location))
    if (!changed || options.now - changed < LONG_AGO) continue
    items.push({
      id: `program:${program.id}`,
      path: location,
      name: program.displayName,
      category: 'programs',
      kind: 'unused-program',
      risk: 'keep',
      size: program.estimatedSize,
      lastChanged: changed,
      needsAdmin: false,
      rebuildableCache: false,
      complete: true
    })
  }
  return items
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
