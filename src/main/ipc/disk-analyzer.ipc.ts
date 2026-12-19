import { BrowserWindow, ipcMain, shell } from 'electron'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'
import { join, basename, dirname, sep } from 'path'
import { IPC } from '../../shared/channels'
import { extname } from 'path'
import { isAdmin } from '../services/elevation'
import { disk } from '../guided/disk'
import { checkItem } from '../guided/checks'
import { factsForThisPc } from '../guided/system'
import { RecycleRefused } from '../services/recycle-limit'
import { moveToRecycleBin } from '../services/recycle'
import { analyzeArgument, localFolder } from '../services/explorer-menu'
import type {
  DiskNode,
  DiskListing,
  DiskTrashResult,
  DriveInfo,
  FileTypeInfo,
  DiskRepairResult,
  DiskRepairProgress
} from '../../shared/types'
import type { WindowGetter } from './index'
import { psUtf8, ConsoleOutputDecoder } from '../services/exec-utf8'

const execFileAsync = promisify(execFile)

const MAX_DEPTH = 3
const LIST_LIMIT = 500

// ── Internal helpers ──

interface Walk {
  /** Ids of files with several hard links that have been counted. */
  seen: Set<string>
  /** Paths left out because the same file was already counted under another path. */
  repeats: Set<string>
  /** Size of every folder walked. */
  sizes: Map<string, number>
  onFile?: (name: string, size: number) => void
}

/**
 * What the last analysis found: the only folders whose contents can be listed, and the
 * items listed so far (path to size), which are the only ones that can be acted on.
 */
let analysis: (Pick<Walk, 'sizes' | 'repeats'> & { listed: Map<string, number> }) | null = null

/** A folder asked for from File Explorer that the window has not taken yet. */
let requested: string | null = null

/** Note the folder a start of the app asked for, and tell an open window. */
export function requestFolderAnalysis(
  argv: readonly string[],
  window: BrowserWindow | null = null
): void {
  const folder = analyzeArgument(argv)
  if (!folder) return
  requested = folder
  if (window && !window.isDestroyed()) window.webContents.send(IPC.DISK_FOLDER_REQUESTED)
}

const newWalk = (): Walk => ({ seen: new Set(), repeats: new Set(), sizes: new Map() })

/** The room a file takes on the disk, and its id if other paths can lead to it. */
async function fileSpace(path: string): Promise<{ size: number; id: string | null }> {
  const info = await disk.lstat(path, { bigint: true })
  return {
    size: Number(info.blocks) * 512,
    id: info.nlink > 1n ? `${info.dev}:${info.ino}` : null
  }
}

/** Measure everything under a folder. Links are neither entered nor counted. */
async function walk(dirPath: string, depth: number, state: Walk): Promise<DiskNode> {
  const node: DiskNode = {
    name: basename(dirPath) || dirPath,
    path: dirPath,
    size: 0,
    children: []
  }

  try {
    const entries = await disk.readdir(dirPath, { withFileTypes: true })

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const fullPath = join(dirPath, entry.name)
      try {
        if (entry.isDirectory()) {
          const child = await walk(fullPath, depth + 1, state)
          node.size += child.size
          // The returned tree stays shallow; deeper folders are listed on demand.
          if (depth < MAX_DEPTH) node.children!.push(child)
        } else {
          const { size, id } = await fileSpace(fullPath)
          if (id && state.seen.has(id)) {
            state.repeats.add(fullPath)
            continue
          }
          if (id) state.seen.add(id)
          node.size += size
          state.onFile?.(entry.name, size)
        }
      } catch {
        // Skip inaccessible
      }
    }
  } catch {
    // Inaccessible directory
  }

  state.sizes.set(dirPath, node.size)
  node.children!.sort((a, b) => b.size - a.size)
  return node
}

function sendProgress(
  mainWindow: BrowserWindow | null,
  category: string,
  currentPath: string,
  itemsFound: number,
  sizeFound: number
): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send(IPC.SCAN_PROGRESS, {
    phase: 'scanning',
    category,
    currentPath,
    progress: 50,
    itemsFound,
    sizeFound
  })
}

export async function analyzeFolder(
  root: string,
  mainWindow: BrowserWindow | null = null
): Promise<DiskNode> {
  analysis = null
  const state = newWalk()
  const node = await walk(root, 0, state)
  analysis = { sizes: state.sizes, repeats: state.repeats, listed: new Map() }
  sendProgress(mainWindow, 'disk', root, node.children!.length, node.size)
  return node
}

export async function fileTypesUnder(
  root: string,
  mainWindow: BrowserWindow | null = null
): Promise<FileTypeInfo[]> {
  const extMap = new Map<string, { size: number; count: number }>()
  const state = newWalk()
  state.onFile = (name, size) => {
    const ext = (extname(name) || '(no extension)').toLowerCase()
    const existing = extMap.get(ext)
    if (existing) {
      existing.size += size
      existing.count += 1
    } else {
      extMap.set(ext, { size, count: 1 })
    }
  }
  await walk(root, 0, state)
  sendProgress(mainWindow, 'disk-file-types', root, extMap.size, 0)

  return [...extMap.entries()]
    .map(([extension, data]) => ({ extension, totalSize: data.size, fileCount: data.count }))
    .sort((a, b) => b.totalSize - a.totalSize)
}

/** The biggest things directly in a folder of the last analysis. */
async function listFolder(dirPath: unknown): Promise<DiskListing> {
  const nothing: DiskListing = { items: [], rest: { count: 0, size: 0 } }
  const known = analysis
  if (!known || typeof dirPath !== 'string' || !known.sizes.has(dirPath)) return nothing

  let entries
  try {
    entries = await disk.readdir(dirPath, { withFileTypes: true })
  } catch {
    return nothing
  }

  const found: DiskNode[] = []
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const path = join(dirPath, entry.name)
    if (entry.isDirectory()) {
      const size = known.sizes.get(path)
      // A folder made since the analysis has no size yet.
      if (size !== undefined) found.push({ name: entry.name, path, size, children: [] })
      continue
    }
    try {
      const { size } = await fileSpace(path)
      found.push({
        name: entry.name,
        path,
        size: known.repeats.has(path) ? 0 : size,
        isFile: true
      })
    } catch {
      // Skip inaccessible
    }
  }

  found.sort((a, b) => b.size - a.size)
  const items = found.slice(0, LIST_LIMIT)
  for (const item of items) known.listed.set(item.path, item.size)
  const others = found.slice(LIST_LIMIT)
  return {
    items,
    rest: { count: others.length, size: others.reduce((sum, item) => sum + item.size, 0) }
  }
}

const isListed = (path: unknown): path is string =>
  typeof path === 'string' && !!analysis?.listed.has(path)

/** Take a removed item out of the last analysis, and its size out of the folders above. */
function forget(known: NonNullable<typeof analysis>, path: string): void {
  const size = known.listed.get(path) ?? 0
  const gone = (other: string): boolean => other === path || other.startsWith(path + sep)
  for (const other of known.listed.keys()) if (gone(other)) known.listed.delete(other)
  for (const other of known.sizes.keys()) if (gone(other)) known.sizes.delete(other)
  for (let folder = dirname(path); known.sizes.has(folder); folder = dirname(folder)) {
    known.sizes.set(folder, known.sizes.get(folder)! - size)
    if (dirname(folder) === folder) break
  }
}

/** Move one listed item to the Recycle Bin, if every safety check passes. */
async function trashListed(path: unknown): Promise<DiskTrashResult> {
  const known = analysis
  if (!known || !isListed(path)) return { ok: false, reason: 'not-listed' }
  // The protected places are Windows ones, so nothing is removed elsewhere.
  if (process.platform !== 'win32') return { ok: false, reason: 'failed' }

  try {
    const report = await checkItem({ path }, await factsForThisPc())
    const [failure] = report.failures
    if (failure) return { ok: false, reason: failure.check, detail: failure.detail }
    if (report.holds.length) return { ok: false, reason: 'secrets' }
    await moveToRecycleBin(path)
  } catch (error) {
    return { ok: false, reason: error instanceof RecycleRefused ? error.reason : 'failed' }
  }
  forget(known, path)
  return { ok: true }
}

// ── Exported core logic ──

export async function getDrives(): Promise<DriveInfo[]> {
  if (process.platform === 'win32') {
    try {
      const driveScript = `$fixed = (Get-WmiObject Win32_LogicalDisk | Where-Object { $_.DriveType -eq 3 }).DeviceID -replace ':',''; $system = $env:SystemDrive.TrimEnd(':'); Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null -and $fixed -contains $_.Name } | ForEach-Object { "$($_.Name)|$($_.Description)|$($_.Used)|$($_.Free)|$($_.Name -eq $system)" }`
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-Command', psUtf8(driveScript)],
        { timeout: 10000, windowsHide: true }
      )

      const drives: DriveInfo[] = []
      for (const line of stdout.trim().split('\n')) {
        const [letter, label, used, free, isSystem] = line.trim().split('|')
        if (letter && used && free) {
          const usedSpace = parseInt(used) || 0
          const freeSpace = parseInt(free) || 0
          drives.push({
            letter: letter.trim(),
            label: label?.trim() || letter.trim(),
            isSystem: isSystem?.trim().toLowerCase() === 'true',
            totalSize: usedSpace + freeSpace,
            freeSpace,
            usedSpace
          })
        }
      }
      return drives
    } catch {
      return []
    }
  }

  // macOS / Linux: parse `df` output for mounted filesystems
  try {
    const { stdout } = await execFileAsync('df', ['-Pk'], { timeout: 10000 })
    const drives: DriveInfo[] = []
    const lines = stdout.trim().split('\n').slice(1) // skip header
    for (const line of lines) {
      const parts = line.trim().split(/\s+/)
      if (parts.length < 6) continue
      const totalKb = parseInt(parts[1]) || 0
      const usedKb = parseInt(parts[2]) || 0
      const freeKb = parseInt(parts[3]) || 0
      const mount = parts.slice(5).join(' ')
      // Only include real filesystems (skip tmpfs, devfs, etc.)
      if (!parts[0].startsWith('/dev/')) continue
      drives.push({
        letter: mount,
        label: mount === '/' ? 'Root' : basename(mount),
        isSystem: mount === '/',
        totalSize: totalKb * 1024,
        freeSpace: freeKb * 1024,
        usedSpace: usedKb * 1024
      })
    }
    return drives
  } catch {
    return []
  }
}

/** Resolve a drive identifier to a root path (Windows letter or Unix mount path) */
function resolveRootPath(drive: string): string | null {
  if (typeof drive !== 'string' || !drive) return null
  if (process.platform === 'win32') {
    if (/^[A-Za-z]$/.test(drive)) return `${drive.toUpperCase()}:\\`
    return null
  }
  // Unix: accept absolute paths (mount points returned by getDrives)
  if (drive.startsWith(sep)) return drive
  return null
}

export async function analyzeDisk(
  drive: string,
  mainWindow: BrowserWindow | null = null
): Promise<DiskNode> {
  const rootPath = resolveRootPath(drive)
  if (!rootPath) return { name: '', path: '', size: 0, children: [] }
  return analyzeFolder(rootPath, mainWindow)
}

export async function getFileTypes(
  drive: string,
  mainWindow: BrowserWindow | null = null
): Promise<FileTypeInfo[]> {
  const rootPath = resolveRootPath(drive)
  if (!rootPath) return []
  return fileTypesUnder(rootPath, mainWindow)
}

// ── Disk Repair helpers (Windows SFC / DISM) ──

function sendRepairProgress(win: BrowserWindow | null, data: DiskRepairProgress): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send(IPC.DISK_REPAIR_PROGRESS, data)
  }
}

/**
 * Run SFC /scannow and stream progress to the renderer.
 * SFC outputs progress lines like "Verification 42% complete."
 */
async function runSfc(drive: string, getWindow: WindowGetter): Promise<DiskRepairResult> {
  if (process.platform !== 'win32') {
    return {
      tool: 'sfc',
      success: false,
      exitCode: null,
      summary: 'SFC is only available on Windows',
      log: '',
      requiresReboot: false,
      needsAdmin: false
    }
  }
  if (!isAdmin()) {
    return {
      tool: 'sfc',
      success: false,
      exitCode: null,
      summary: 'Administrator privileges required to run SFC',
      log: '',
      requiresReboot: false,
      needsAdmin: true
    }
  }

  // Validate drive letter — must be a single A-Z character
  const safeDrive = /^[A-Za-z]$/.test(drive) ? drive.toUpperCase() : 'C'

  return new Promise((resolve) => {
    const args = ['/scannow']
    // If a non-system drive is specified, use /offbootdir and /offwindir
    if (safeDrive !== 'C') {
      args.push(`/offbootdir=${safeDrive}:\\`, `/offwindir=${safeDrive}:\\Windows`)
    }

    const child = spawn('cmd', ['/c', 'chcp 65001 >nul & sfc', ...args], { windowsHide: true })
    let stdout = ''
    let lastPercent = 0
    // sfc.exe ignores the code page and emits UTF-16LE when stdout is a pipe
    const decoder = new ConsoleOutputDecoder()
    const stderrDecoder = new ConsoleOutputDecoder()

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = decoder.write(chunk)
      stdout += text
      // Parse progress from SFC output like "Verification 42% complete."
      const match = text.match(/(\d+)\s*%/i)
      if (match) {
        const pct = parseInt(match[1])
        if (pct > lastPercent) {
          lastPercent = pct
          sendRepairProgress(getWindow(), {
            tool: 'sfc',
            phase: 'running',
            percent: pct,
            message: `System File Checker: ${pct}% complete`
          })
        }
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      stdout += stderrDecoder.write(chunk)
    })

    child.on('error', (err) => {
      sendRepairProgress(getWindow(), {
        tool: 'sfc',
        phase: 'failed',
        percent: 0,
        message: `SFC failed to start: ${err.message}`
      })
      resolve({
        tool: 'sfc',
        success: false,
        exitCode: null,
        summary: `Failed to start SFC: ${err.message}`,
        log: stdout,
        requiresReboot: false,
        needsAdmin: false
      })
    })

    child.on('close', (code) => {
      stdout += decoder.end() + stderrDecoder.end()
      const success = code === 0
      let summary: string
      if (stdout.includes('did not find any integrity violations')) {
        summary = 'No integrity violations found — your system files are healthy.'
      } else if (stdout.includes('successfully repaired')) {
        summary = 'Windows found and repaired corrupted system files.'
      } else if (stdout.includes('found corrupt files but was unable to fix')) {
        summary =
          'Corrupted files were found but could not be repaired. Try running DISM first, then SFC again.'
      } else if (success) {
        summary = 'SFC completed successfully.'
      } else {
        summary = `SFC exited with code ${code}.`
      }

      // Check for reboot indicators — use specific phrases, not generic words
      const requiresReboot = /pending system repair|restart your computer|reboot.*required/i.test(
        stdout
      )
      sendRepairProgress(getWindow(), {
        tool: 'sfc',
        phase: success ? 'done' : 'failed',
        percent: 100,
        message: summary
      })
      resolve({
        tool: 'sfc',
        success,
        exitCode: code,
        summary,
        log: stdout,
        requiresReboot,
        needsAdmin: false
      })
    })
  })
}

/**
 * Run DISM /Online /Cleanup-Image /RestoreHealth and stream progress.
 * DISM outputs progress like "[==                 10.0%                 ]"
 */
async function runDism(getWindow: WindowGetter): Promise<DiskRepairResult> {
  if (process.platform !== 'win32') {
    return {
      tool: 'dism',
      success: false,
      exitCode: null,
      summary: 'DISM is only available on Windows',
      log: '',
      requiresReboot: false,
      needsAdmin: false
    }
  }
  if (!isAdmin()) {
    return {
      tool: 'dism',
      success: false,
      exitCode: null,
      summary: 'Administrator privileges required to run DISM',
      log: '',
      requiresReboot: false,
      needsAdmin: true
    }
  }

  return new Promise((resolve) => {
    const child = spawn(
      'cmd',
      ['/c', 'chcp 65001 >nul & DISM', '/Online', '/Cleanup-Image', '/RestoreHealth'],
      { windowsHide: true }
    )
    let stdout = ''
    let lastPercent = 0
    const dismDecoder = new ConsoleOutputDecoder()
    const dismStderrDecoder = new ConsoleOutputDecoder()

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = dismDecoder.write(chunk)
      stdout += text
      const match = text.match(/(\d+(?:\.\d+)?)\s*%/i)
      if (match) {
        const pct = Math.round(parseFloat(match[1]))
        if (pct > lastPercent) {
          lastPercent = pct
          sendRepairProgress(getWindow(), {
            tool: 'dism',
            phase: 'running',
            percent: pct,
            message: `DISM RestoreHealth: ${pct}% complete`
          })
        }
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      stdout += dismStderrDecoder.write(chunk)
    })

    child.on('error', (err) => {
      sendRepairProgress(getWindow(), {
        tool: 'dism',
        phase: 'failed',
        percent: 0,
        message: `DISM failed to start: ${err.message}`
      })
      resolve({
        tool: 'dism',
        success: false,
        exitCode: null,
        summary: `Failed to start DISM: ${err.message}`,
        log: stdout,
        requiresReboot: false,
        needsAdmin: false
      })
    })

    child.on('close', (code) => {
      stdout += dismDecoder.end() + dismStderrDecoder.end()
      const success = code === 0
      let summary: string
      if (stdout.includes('The restore operation completed successfully')) {
        summary = 'DISM successfully repaired the Windows component store.'
      } else if (stdout.includes('No component store corruption detected')) {
        summary = 'No component store corruption detected — image is healthy.'
      } else if (success) {
        summary = 'DISM completed successfully.'
      } else {
        summary = `DISM exited with code ${code}. Check the log for details.`
      }

      // Check for reboot indicators — use specific phrases to avoid false positives
      const requiresReboot = /restart your computer|reboot.*required|pending reboot/i.test(stdout)
      sendRepairProgress(getWindow(), {
        tool: 'dism',
        phase: success ? 'done' : 'failed',
        percent: 100,
        message: summary
      })
      resolve({
        tool: 'dism',
        success,
        exitCode: code,
        summary,
        log: stdout,
        requiresReboot,
        needsAdmin: false
      })
    })
  })
}

/**
 * Run CHKDSK on a drive and stream progress to the renderer.
 * CHKDSK outputs progress like "Stage 1: ... (42% complete)"
 */
async function runChkdsk(drive: string, getWindow: WindowGetter): Promise<DiskRepairResult> {
  if (process.platform !== 'win32') {
    return {
      tool: 'chkdsk',
      success: false,
      exitCode: null,
      summary: 'CHKDSK is only available on Windows',
      log: '',
      requiresReboot: false,
      needsAdmin: false
    }
  }
  if (!isAdmin()) {
    return {
      tool: 'chkdsk',
      success: false,
      exitCode: null,
      summary: 'Administrator privileges required to run CHKDSK',
      log: '',
      requiresReboot: false,
      needsAdmin: true
    }
  }

  const safeDrive = /^[A-Za-z]$/.test(drive) ? drive.toUpperCase() : 'C'

  return new Promise((resolve) => {
    const child = spawn('cmd', ['/c', `chcp 65001 >nul & chkdsk ${safeDrive}: /scan`], {
      windowsHide: true
    })
    let stdout = ''
    let lastPercent = 0
    const decoder = new ConsoleOutputDecoder()
    const stderrDecoder = new ConsoleOutputDecoder()

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = decoder.write(chunk)
      stdout += text
      const match = text.match(/(\d+)\s*percent/i) || text.match(/(\d+)\s*%/i)
      if (match) {
        const pct = parseInt(match[1])
        if (pct > lastPercent) {
          lastPercent = pct
          sendRepairProgress(getWindow(), {
            tool: 'chkdsk',
            phase: 'running',
            percent: pct,
            message: `CHKDSK: ${pct}% complete`
          })
        }
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      stdout += stderrDecoder.write(chunk)
    })

    child.on('error', (err) => {
      sendRepairProgress(getWindow(), {
        tool: 'chkdsk',
        phase: 'failed',
        percent: 0,
        message: `CHKDSK failed to start: ${err.message}`
      })
      resolve({
        tool: 'chkdsk',
        success: false,
        exitCode: null,
        summary: `Failed to start CHKDSK: ${err.message}`,
        log: stdout,
        requiresReboot: false,
        needsAdmin: false
      })
    })

    child.on('close', (code) => {
      stdout += decoder.end() + stderrDecoder.end()
      // CHKDSK exit codes: 0 = no errors, 1 = errors found & fixed,
      // 2 = cleanup performed, 3 = could not check the disk.
      // Codes 0–2 are successful completions.
      const success = code !== null && code <= 2
      let summary: string
      if (stdout.includes('Windows has scanned the file system and found no problems')) {
        summary = 'No file system errors found — disk is healthy.'
      } else if (stdout.includes('Windows has made corrections to the file system')) {
        summary = 'File system errors were found and repaired.'
      } else if (stdout.includes('no further action is required')) {
        summary = 'CHKDSK completed — no further action required.'
      } else if (code === 1) {
        summary = 'Errors were found and fixed successfully.'
      } else if (code === 2) {
        summary = 'CHKDSK completed disk cleanup.'
      } else if (code === 0) {
        summary = 'CHKDSK completed successfully.'
      } else {
        summary = `CHKDSK exited with code ${code}. Check the log for details.`
      }

      const requiresReboot =
        /restart your computer|schedule.*check.*restart|cannot run.*volume is in use/i.test(stdout)
      sendRepairProgress(getWindow(), {
        tool: 'chkdsk',
        phase: success ? 'done' : 'failed',
        percent: 100,
        message: summary
      })
      resolve({
        tool: 'chkdsk',
        success,
        exitCode: code,
        summary,
        log: stdout,
        requiresReboot,
        needsAdmin: false
      })
    })
  })
}

// ── IPC registration ──

export function registerDiskAnalyzerIpc(getWindow: WindowGetter): void {
  ipcMain.handle(IPC.DISK_DRIVES, () => getDrives())

  ipcMain.handle(IPC.DISK_FILE_TYPES, (_event, drive: string) => getFileTypes(drive, getWindow()))

  ipcMain.handle(IPC.DISK_ANALYZE, (_event, drive: string) => analyzeDisk(drive, getWindow()))

  ipcMain.handle(IPC.DISK_ANALYZE_FOLDER, (_event, path: unknown) => {
    const folder = localFolder(path)
    if (!folder) throw new Error('Not a folder on this PC')
    return analyzeFolder(folder, getWindow())
  })

  ipcMain.handle(IPC.DISK_TAKE_FOLDER_REQUEST, () => {
    const folder = requested
    requested = null
    return folder
  })

  ipcMain.handle(IPC.DISK_CHILDREN, (_event, path: unknown) => listFolder(path))

  ipcMain.handle(IPC.DISK_OPEN, (_event, path: unknown) => {
    if (isListed(path)) shell.showItemInFolder(path)
  })

  ipcMain.handle(IPC.DISK_TRASH, (_event, path: unknown) => trashListed(path))

  ipcMain.handle(IPC.DISK_OPEN_STORAGE_SETTINGS, () =>
    shell.openExternal('ms-settings:storagesense')
  )

  // Disk repair
  ipcMain.handle(IPC.DISK_REPAIR_SFC, async (_event, drive: unknown): Promise<DiskRepairResult> => {
    const safeDrive = typeof drive === 'string' && /^[A-Za-z]$/.test(drive) ? drive : 'C'
    return runSfc(safeDrive, getWindow)
  })

  ipcMain.handle(IPC.DISK_REPAIR_DISM, async (): Promise<DiskRepairResult> => {
    return runDism(getWindow)
  })

  ipcMain.handle(
    IPC.DISK_REPAIR_CHKDSK,
    async (_event, drive: unknown): Promise<DiskRepairResult> => {
      const safeDrive = typeof drive === 'string' && /^[A-Za-z]$/.test(drive) ? drive : 'C'
      return runChkdsk(safeDrive, getWindow)
    }
  )
}
