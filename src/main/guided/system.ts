/** Guided Cleanup connected to the PC the app is running on. */
import { execFile } from 'child_process'
import { statfs } from 'fs/promises'
import { app } from 'electron'
import { promisify } from 'util'
import type { GuidedScan } from '../../shared/guided-types'
import { getPlatform } from '../platform'
import { queryFileBlockers } from '../services/cleaner-blockers'
import { isAdmin } from '../services/elevation'
import { psUtf8 } from '../services/exec-utf8'
import { logError } from '../services/logger'
import { getInstalledProgramsFull } from '../services/program-uninstaller'
import { emptyRecycleBinFast } from '../services/recycle-bin-cleaner'
import { queryRecycleBinStats } from '../services/recycle-bin-stats'
import { getSettings } from '../services/settings-store'
import type { SystemFacts } from './checks'
import type { CleanupDeps } from './cleanup'
import {
  elevateThroughWindows,
  machineEnvironment,
  runElevatedStep,
  startAndWaitScript,
  type ElevatedArguments
} from './elevated'
import { protectedFolders } from './protected-paths'
import { scanDrive } from './providers/drive-scan'
import { readInventory } from './providers/inventory'
import { collectSystemFacts } from './system-facts'

const powerShell = async (script: string, env?: NodeJS.ProcessEnv): Promise<string> => {
  const args = ['-NoProfile', '-NonInteractive', '-Command', psUtf8(script)]
  const { stdout } = await promisify(execFile)('powershell.exe', args, { env, windowsHide: true })
  return stdout
}

export async function scanThisPc(
  drive: string,
  options: {
    env?: NodeJS.ProcessEnv
    signal?: AbortSignal
    onProgress?: (path: string) => void
  } = {}
): Promise<GuidedScan> {
  const { env = process.env, signal, onProgress } = options
  const facts = await collectSystemFacts(env)
  return scanDrive({
    env,
    drive,
    downloads: app.getPath('downloads'),
    references: facts.references,
    running: facts.running,
    recycleBin: queryRecycleBinStats,
    inventory: () => readInventory(),
    installedPrograms: getInstalledProgramsFull,
    antivirus: async () => (await getPlatform().security.collectAntivirusStatus()).products,
    ownFolders: [app.getPath('userData')],
    now: Date.now(),
    signal,
    onProgress
  })
}

/** What the pre-delete checks need, read from this PC now. */
export async function factsForThisPc(env: NodeJS.ProcessEnv = process.env): Promise<SystemFacts> {
  return {
    protectedFolders: protectedFolders(env, {
      documents: app.getPath('documents'),
      pictures: app.getPath('pictures'),
      videos: app.getPath('videos'),
      music: app.getPath('music'),
      desktop: app.getPath('desktop'),
      downloads: app.getPath('downloads')
    }),
    ...(await collectSystemFacts(env)),
    exclusions: getSettings().exclusions,
    findLocks: queryFileBlockers
  }
}

const recycleBin = { query: queryRecycleBinStats, empty: emptyRecycleBinFast }

async function freeSpace(drive: string): Promise<number | null> {
  try {
    const info = await statfs(`${drive.charAt(0)}:\\`)
    return info.bavail * info.bsize
  } catch {
    return null
  }
}

/** A second copy of this app; in development Electron also needs the app's folder. */
async function launchAsAdministrator(args: string[]): Promise<void> {
  const all = app.isPackaged ? args : [app.getAppPath(), ...args]
  await powerShell(startAndWaitScript(app.getPath('exe'), all))
}

export function cleanupDepsForThisPc(
  drive: string,
  options: { signal?: AbortSignal; onProgress?: CleanupDeps['onProgress'] } = {}
): CleanupDeps {
  return {
    facts: () => factsForThisPc(),
    recycleBin,
    freeSpace: () => freeSpace(drive),
    signal: options.signal,
    onProgress: options.onProgress,
    elevate: isAdmin()
      ? null
      : elevateThroughWindows({
          folder: app.getPath('userData'),
          launch: launchAsAdministrator
        })
  }
}

/** The whole of the administrator copy: do the one step, then quit. */
export async function runGuidedElevated(args: ElevatedArguments): Promise<void> {
  try {
    if (!isAdmin()) throw new Error('The administrator step was started without those rights')
    const env = await machineEnvironment(process.env, powerShell)
    await runElevatedStep(args, {
      scan: async (drive) => (await scanThisPc(drive, { env })).items,
      // The app that asked measures the space.
      cleanup: { facts: () => factsForThisPc(env), recycleBin, freeSpace: async () => null }
    })
    app.exit(0)
  } catch (error) {
    logError('Guided Cleanup administrator step failed:', error)
    app.exit(1)
  }
}
