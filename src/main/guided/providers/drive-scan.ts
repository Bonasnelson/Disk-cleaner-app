import { join } from 'path'
import type { GuidedItem, GuidedScan, GuidedWarning } from '../../../shared/guided-types'
import type { InstalledProgram } from '../../../shared/types'
import type { Reference } from '../checks'
import { aiSessions } from './ai-sessions'
import type { Inventory } from './inventory'
import { removedProgramFolders } from './removed-programs'
import { editorProjects, installedRuntimes } from './runtimes'
import { inReviewOrder, scanLocations, type ScanOptions } from './scan'
import { unusedPrograms } from './unused-programs'
import { antivirusWarning, licenceBypassWarning } from './warnings'

export interface DriveScanOptions extends ScanOptions {
  running: Reference[] | null
  inventory: () => Promise<Inventory>
  /** Programs with their size, date and uninstall details. */
  installedPrograms: () => Promise<InstalledProgram[]>
  antivirus: () => Promise<Array<{ name: string; realTimeProtection: boolean }>>
  ownFolders: string[]
  now: number
  /** The administrator step deletes nothing from the large programs, so skips them. */
  skipUnusedPrograms?: boolean
}

export async function scanDrive(options: DriveScanOptions): Promise<GuidedScan> {
  const { env, drive, signal, onProgress } = options
  const unavailable: GuidedScan['unavailable'] = []
  const [inventory, programs] = await Promise.all([
    options.inventory().catch(() => null),
    // A PC always has some programs, so an empty answer is a failed one.
    options.installedPrograms().then(
      (list) => (list.length ? list : null),
      () => null
    )
  ])

  const items = await scanLocations(options)
  const sessions = await aiSessions({ env, drive, now: options.now, signal })
  items.push(...sessions.items)

  if (inventory && options.running) {
    items.push(
      ...(await removedProgramFolders({
        env,
        drive,
        inventory,
        running: options.running,
        listed: items,
        ownFolders: options.ownFolders,
        now: options.now,
        signal,
        onProgress
      }))
    )
  } else unavailable.push('leftovers')

  if (inventory) {
    const runtimes = await installedRuntimes({
      env,
      drive,
      pythons: inventory.pythons,
      programs: programs ?? [],
      projects: [...new Set([...(await editorProjects(env)), ...sessions.projects])],
      signal,
      onProgress
    })
    items.push(...runtimes.filter((runtime) => !listed(items, runtime)))
  } else unavailable.push('runtimes')

  if (!programs) unavailable.push('programs')
  else if (!options.skipUnusedPrograms) {
    const { now } = options
    items.push(...(await unusedPrograms({ programs, env, drive, now, signal, onProgress })))
  }

  const warnings: GuidedWarning[] = []
  const bypass = await licenceBypassWarning({
    folders: foldersToName(options),
    programs: [...(inventory?.programs ?? []), ...(programs ?? [])].map((p) => p.displayName)
  })
  if (bypass) warnings.push(bypass)
  try {
    const clash = antivirusWarning(await options.antivirus())
    if (clash) warnings.push(clash)
  } catch {
    unavailable.push('antivirus')
  }

  signal?.throwIfAborted()
  return { items: inReviewOrder(items), warnings, unavailable }
}

/** A runtime already offered as an unused download is not repeated. */
function listed(items: GuidedItem[], runtime: GuidedItem): boolean {
  return items.some((item) => item.id === runtime.id)
}

/** Where a licence bypass tool would show up by name. */
function foldersToName({ env, downloads }: DriveScanOptions): string[] {
  return [
    downloads,
    env.USERPROFILE && join(env.USERPROFILE, 'Desktop'),
    env.ProgramFiles,
    env['ProgramFiles(x86)'],
    env.LOCALAPPDATA,
    env.APPDATA,
    env.ProgramData,
    env.SystemDrive && join(env.SystemDrive, '\\')
  ].filter((folder): folder is string => !!folder)
}
