import { isAbsolute, join } from 'path'
import type { GuidedItem } from '../../shared/guided-types'
import type { InstalledProgram } from '../../shared/types'
import { isWithin } from './protected-paths'
import type { Inventory } from './providers/inventory'

/*
 * A development setting that points Guided Cleanup at a made-up folder tree, so
 * the whole flow can be tried without touching anything real.
 * `scripts/made-up-guided-tree.mjs` builds such a tree.
 */

export function madeUpFolder(env: NodeJS.ProcessEnv, packaged: boolean): string | null {
  const folder = env.TIDY_DRIVE_TEST_TREE
  if (!folder || packaged) return null
  // Falling back to the real PC here would be a surprise with a delete button.
  if (!isAbsolute(folder)) throw new Error('TIDY_DRIVE_TEST_TREE must be a full path')
  return folder
}

export function madeUpEnvironment(folder: string, real: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const home = join(folder, 'Users', 'me')
  const drive = join(folder, 'drive')
  return {
    SystemRoot: real.SystemRoot,
    SystemDrive: drive,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    TEMP: join(home, 'AppData', 'Local', 'Temp'),
    ProgramData: join(drive, 'ProgramData'),
    ProgramFiles: join(drive, 'Program Files'),
    'ProgramFiles(x86)': join(drive, 'Program Files (x86)')
  }
}

/** The last safeguard: whatever a scan turns up, only made-up rows are listed. */
export function insideOnly(items: GuidedItem[], folder: string): GuidedItem[] {
  return items.filter(
    (item) =>
      // The Recycle Bin of this mode is pretend, see madeUpRecycleBin.
      item.category === 'recycle-bin' ||
      [item.path, ...(item.also ?? [])].every((path) => isWithin(path, folder))
  )
}

let binned = 3 * 1024 * 1024

export const madeUpRecycleBin = {
  query: async () => ({ count: binned ? 4 : 0, size: binned }),
  empty: async () => {
    binned = 0
    return { payloadsFailed: 0 }
  }
}

export const madeUpInventory: Inventory = { programs: [], storeApps: [], pythons: [] }

export function madeUpPrograms(env: NodeJS.ProcessEnv): InstalledProgram[] {
  return [
    {
      id: 'made-up-studio',
      displayName: 'Made-up Studio',
      publisher: 'Example',
      displayVersion: '1.0',
      installDate: '20240101',
      estimatedSize: 3 * 1024 * 1024,
      installLocation: join(env.ProgramFiles as string, 'Made-up Studio'),
      uninstallString: 'uninstall.exe',
      quietUninstallString: '',
      displayIcon: '',
      registryKey: 'made-up',
      isSystemComponent: false,
      isWindowsInstaller: false,
      lastUsed: 0
    }
  ]
}

export const madeUpAntivirus = [
  { name: 'Example Antivirus', realTimeProtection: true },
  { name: 'Sample Security', realTimeProtection: true }
]
