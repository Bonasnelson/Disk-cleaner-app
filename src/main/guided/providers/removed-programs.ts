import { readdir } from 'fs/promises'
import { join } from 'path'
import type { GuidedItem } from '../../../shared/guided-types'
import {
  buildMatchTokens,
  isSafeFolder,
  matchesInstalledProgram
} from '../../services/uninstall-leftovers'
import { mentions, type Reference } from '../checks'
import { isWithin } from '../protected-paths'
import type { Inventory } from './inventory'
import { measureItem, onDrive } from './measure'

export interface RemovedProgramOptions {
  env: NodeJS.ProcessEnv
  drive: string
  inventory: Inventory
  running: Reference[]
  /** Rows other parts already list. */
  listed: Array<Pick<GuidedItem, 'path'>>
  /** Folders of this app itself. */
  ownFolders: string[]
  now: number
  signal?: AbortSignal
  onProgress?: (path: string) => void
}

// Something that changed this recently is still being used, installed entry or not.
const UNTOUCHED_FOR = 30 * 24 * 60 * 60 * 1000

// Windows' own folders and the records software licences are checked against:
// none has an uninstall entry, and removing one breaks something.
const NEVER_LEFTOVER =
  /^(virtualstore|elevateddiagnostics|placeholdertilelogofolder|whesvc|servicehub|flexnet|regid\..*)$/i

/**
 * Folders no installed program or Store app accounts for. A name match is all
 * there is to go on, so every one is for the user to check.
 */
export async function removedProgramFolders(
  options: RemovedProgramOptions
): Promise<GuidedItem[]> {
  const { env, inventory } = options
  const installed = [
    ...inventory.programs,
    ...inventory.storeApps.flatMap((app) =>
      [app.name, app.name.slice(app.name.lastIndexOf('.') + 1)].map((displayName) => ({
        displayName,
        publisher: '',
        installLocation: app.installLocation
      }))
    )
  ]
  const locations = installed.flatMap((program) => program.installLocation || [])

  const programRoots = [env.ProgramFiles, env['ProgramFiles(x86)']]
  const inPrograms = (await Promise.all(programRoots.map(folderNames))).flat()
  // A portable program in Program Files has no uninstall entry but owns its data.
  const forData = buildMatchTokens([
    ...installed,
    ...inPrograms.map((displayName) => ({ displayName, publisher: '', installLocation: '' }))
  ])
  const forPrograms = buildMatchTokens(installed)

  const roots = [
    { folder: env.LOCALAPPDATA, tokens: forData, needsAdmin: false },
    { folder: env.APPDATA, tokens: forData, needsAdmin: false },
    { folder: env.ProgramData, tokens: forData, needsAdmin: true },
    ...programRoots.map((folder) => ({ folder, tokens: forPrograms, needsAdmin: true }))
  ]

  const items: GuidedItem[] = []
  for (const { folder, tokens, needsAdmin } of roots) {
    if (!folder || !onDrive(folder, options.drive)) continue
    for (const name of await folderNames(folder)) {
      options.signal?.throwIfAborted()
      if (NEVER_LEFTOVER.test(name) || isSafeFolder(name)) continue
      if (matchesInstalledProgram(name, tokens)) continue
      const path = join(folder, name)
      const belongsToSomething =
        options.ownFolders.some((own) => isWithin(own, path) || isWithin(path, own)) ||
        options.listed.some((item) => isWithin(item.path, path) || isWithin(path, item.path)) ||
        locations.some((location) => isWithin(location, path) || isWithin(path, location)) ||
        options.running.some((reference) => mentions(reference.text, path))
      if (belongsToSomething) continue
      options.onProgress?.(path)
      const item = await measureItem(
        [path],
        { name, category: 'leftovers', kind: 'removed-program', risk: 'check', needsAdmin },
        options.signal
      )
      if (item && options.now - item.lastChanged >= UNTOUCHED_FOR) items.push(item)
    }
  }
  return items
}

/** Real folders only: a link is never listed. */
async function folderNames(folder: string | undefined): Promise<string[]> {
  if (!folder) return []
  try {
    const entries = await readdir(folder, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  } catch {
    return []
  }
}
