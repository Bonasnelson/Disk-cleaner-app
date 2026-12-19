/** Guided Cleanup connected to the PC the app is running on. */
import { execFile } from 'child_process'
import { realpathSync } from 'fs'
import { statfs } from 'fs/promises'
import { app } from 'electron'
import { join } from 'path'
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
import {
  insideOnly,
  madeUpAntivirus,
  madeUpEnvironment,
  madeUpFolder,
  madeUpInventory,
  madeUpPrograms,
  madeUpRecycleBin
} from './made-up-mode'
import { protectedFolders } from './protected-paths'
import { scanDrive } from './providers/drive-scan'
import { readInventory } from './providers/inventory'
import { collectSystemFacts } from './system-facts'

const powerShell = async (script: string, env?: NodeJS.ProcessEnv): Promise<string> => {
  const args = ['-NoProfile', '-NonInteractive', '-Command', psUtf8(script)]
  const { stdout } = await promisify(execFile)('powershell.exe', args, { env, windowsHide: true })
  return stdout
}

/** Set only in development, to try Guided Cleanup on a made-up folder tree. */
function madeUp(): { folder: string; env: NodeJS.ProcessEnv } | null {
  const set = madeUpFolder(process.env, app.isPackaged)
  if (!set) return null
  // TEMP often arrives in its short 8.3 form, which would not match scanned paths.
  const folder = realpathSync.native(set)
  return { folder, env: madeUpEnvironment(folder, process.env) }
}

function knownFolders(pretend: ReturnType<typeof madeUp>) {
  const own = (name: 'documents' | 'pictures' | 'videos' | 'music' | 'desktop' | 'downloads') =>
    pretend
      ? join(pretend.env.USERPROFILE as string, name[0].toUpperCase() + name.slice(1))
      : app.getPath(name)
  return {
    documents: own('documents'),
    pictures: own('pictures'),
    videos: own('videos'),
    music: own('music'),
    desktop: own('desktop'),
    downloads: own('downloads')
  }
}

export async function scanThisPc(
  drive: string,
  options: {
    env?: NodeJS.ProcessEnv
    signal?: AbortSignal
    onProgress?: (path: string) => void
    skipUnusedPrograms?: boolean
  } = {}
): Promise<GuidedScan> {
  const pretend = madeUp()
  const { env = pretend?.env ?? process.env, signal, onProgress, skipUnusedPrograms } = options
  const facts = await collectSystemFacts(env)
  const scan = await scanDrive({
    env,
    drive,
    downloads: knownFolders(pretend).downloads,
    references: facts.references,
    running: facts.running,
    recycleBin: pretend ? madeUpRecycleBin.query : queryRecycleBinStats,
    inventory: pretend ? async () => madeUpInventory : () => readInventory(),
    installedPrograms: pretend ? async () => madeUpPrograms(env) : getInstalledProgramsFull,
    antivirus: pretend
      ? async () => madeUpAntivirus
      : async () => (await getPlatform().security.collectAntivirusStatus()).products,
    ownFolders: [app.getPath('userData')],
    now: Date.now(),
    signal,
    onProgress,
    skipUnusedPrograms
  })
  return pretend ? { ...scan, items: insideOnly(scan.items, pretend.folder) } : scan
}

/** What the pre-delete checks need, read from this PC now. */
export async function factsForThisPc(given?: NodeJS.ProcessEnv): Promise<SystemFacts> {
  const pretend = madeUp()
  const env = given ?? pretend?.env ?? process.env
  return {
    protectedFolders: protectedFolders(env, knownFolders(pretend)),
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
  const pretend = madeUp()
  return {
    facts: () => factsForThisPc(),
    recycleBin: pretend ? madeUpRecycleBin : recycleBin,
    freeSpace: () => freeSpace(drive),
    signal: options.signal,
    onProgress: options.onProgress,
    onError: logError,
    // A made-up tree is the user's own, so it never needs the Windows prompt.
    elevate:
      pretend || isAdmin()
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
      scan: async (drive) => (await scanThisPc(drive, { env, skipUnusedPrograms: true })).items,
      // The app that asked measures the space.
      cleanup: {
        facts: () => factsForThisPc(env),
        recycleBin,
        freeSpace: async () => null,
        onError: logError
      }
    })
    app.exit(0)
  } catch (error) {
    logError('Guided Cleanup administrator step failed:', error)
    app.exit(1)
  }
}
