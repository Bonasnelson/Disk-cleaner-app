import { startStorageHistory, stopStorageHistory } from './services/storage-history'
import { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, shell, Tray } from 'electron'
import { execFile } from 'child_process'
import { readFileSync } from 'fs'
import { promisify } from 'util'
import { join } from 'path'

const execFileAsync = promisify(execFile)
import { killAllChildren } from './services/exec-utf8'
import { IPC } from '../shared/channels'
import { t } from './i18n'
import { registerCleanerIpc } from './ipc'
import { requestFolderAnalysis } from './ipc/disk-analyzer.ipc'
import { elevatedArguments } from './guided/elevated'
import { runGuidedElevated } from './guided/system'
import { getSettings } from './services/settings-store'
import {
  loadWindowState,
  trackWindowState,
  MIN_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT
} from './services/window-state'
import {
  startScheduler,
  stopScheduler,
  getNextScanTime,
  notifyScheduledScanComplete,
  completeScheduleRun,
  authorizeScheduleStep,
  acknowledgeScheduleRun,
  getScheduleRuntime,
  runScheduleNow
} from './services/scheduler'
import { initAutoUpdater } from './services/auto-updater'
import { attachRendererDiagnostics } from './services/renderer-diagnostics'
import { attachCopyContextMenu } from './services/copy-context-menu'
import { cloudAgent } from './services/cloud-agent'
import {
  shouldDisableGpu,
  applyGpuFallbackSwitches,
  registerGpuCrashRecovery
} from './services/gpu-fallback'
import { runCli } from './cli'
import { runDaemon } from './daemon'
import { createWindowsTrayIcon } from './tray-icon'
import { isAdmin } from './services/elevation'
import { skipPortableStartup } from './services/portable'
import { APP_NAME } from '../shared/brand'
import { relaunchForHeadlessLinux } from './services/headless-linux'

// ─── Headless Linux ozone platform selection ─────────────────
// Chromium selects its native Ozone display platform during early C++
// initialization. If running in CLI or daemon mode on Linux without
// an active display server, --ozone-platform=headless must be present on
// process.argv. If omitted by the caller/package, replace this process
// with the required native flags before backend initialization (issue #614).
relaunchForHeadlessLinux()

// ─── Disable hardware acceleration ──────────────────────────
// Must be called before app.whenReady().  On machines with incompatible
// GPU drivers, broken ANGLE, or certain VM setups, Chromium's GPU
// compositor silently fails — resulting in a black window that the user
// can resize but never see content in.  For a system-cleaner utility the
// visual trade-off (software compositing) is negligible.
app.disableHardwareAcceleration()

// ─── Headless mode flags ─────────────────────────────────────
// When running without a GUI (daemon or CLI), disable sandbox
// so Electron works on headless Linux servers without X11/Wayland.
// Native Ozone selection happens before this script; the Linux bootstrap
// above supplies the real argv flags. Appending the switch alone is too late.
if (process.argv.includes('--daemon') || process.argv.includes('--cli')) {
  delete process.env.DISPLAY
  delete process.env.WAYLAND_DISPLAY
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.commandLine.appendSwitch('ozone-platform', 'headless')
}

// ─── Data directory override ────────────────────────────────
// When relaunched as root (macOS/Linux), the elevated process receives
// --kudu-data-dir=<path> so it reads/writes the original user's config
// instead of /var/root/... or /root/...
const dataDirFlag = process.argv.find((a) => a.startsWith('--kudu-data-dir='))
if (dataDirFlag) {
  const dir = dataDirFlag.slice('--kudu-data-dir='.length)
  if (dir && require('path').isAbsolute(dir)) {
    app.setPath('userData', dir)
  }
}

// ─── GPU process fallback ───────────────────────────────────
// disableHardwareAcceleration() still spawns a GPU process; on stripped
// Windows builds that process fails to launch and Chromium fatally aborts
// (issue #203).  If a prior launch hit that, or the user opted in, fully
// disable the GPU process.  Otherwise watch for the failure and recover by
// relaunching with --disable-gpu.  Placed after the data-dir override so
// the marker is read from the correct userData path.
if (shouldDisableGpu()) {
  applyGpuFallbackSwitches()
} else {
  registerGpuCrashRecovery()
}

// ─── Root detection (macOS + Linux) ─────────────────────────
// Chromium refuses to run as root without --no-sandbox.  Also required
// on macOS for clipboard access (paste) in the elevated process.
const isRoot =
  (process.platform === 'linux' || process.platform === 'darwin') &&
  typeof process.getuid === 'function' &&
  process.getuid() === 0

if (isRoot) {
  app.commandLine.appendSwitch('no-sandbox')
  // On some Linux desktops (e.g. Linux Mint / Cinnamon) the software
  // compositor still fails to paint when running as root — the window
  // loads (cursor reacts) but remains grey.  Disabling GPU compositing
  // forces a fallback path that reliably renders.
  if (process.platform === 'linux') {
    app.commandLine.appendSwitch('disable-gpu-compositing')
    app.commandLine.appendSwitch('in-process-gpu')
  }
}

// ─── CLI / Daemon mode ───────────────────────────────────────
// If --cli is passed, run headless and exit — no GUI, no tray.
// If --daemon is passed, run headless cloud agent and stay alive.
// Guided Cleanup starts a copy as administrator for one step, then it quits.
const elevatedStep = elevatedArguments(process.argv)
if (elevatedStep) {
  app.whenReady().then(() => runGuidedElevated(elevatedStep))
} else if (process.argv.includes('--cli')) {
  app.whenReady().then(() => runCli())
} else if (process.argv.includes('--daemon')) {
  app.whenReady().then(() => runDaemon())
} else {
  initGui()
}

function initGui(): void {
  // Prevent multiple instances — if another is already running, focus it and quit this one
  // Development previews can run alongside an installed Kudu copy. Packaged
  // builds keep the normal single-instance guarantee.
  const gotLock = app.isPackaged ? app.requestSingleInstanceLock({ argv: process.argv }) : true
  if (!gotLock) {
    app.quit()
    return
  }

  requestFolderAnalysis(process.argv)

  let mainWindow: BrowserWindow | null = null
  let tray: Tray | null = null
  let ipcRegistered = false
  // Set once the app is actually quitting (Cmd+Q, tray Quit, OS shutdown) so the
  // minimize-to-tray close interceptor lets windows close instead of aborting quit
  let isQuitting = false

  function getIconPath(): string {
    const ext =
      process.platform === 'darwin' ? 'icns' : process.platform === 'linux' ? 'png' : 'ico'
    return app.isPackaged
      ? join(process.resourcesPath, `icon.${ext}`)
      : join(__dirname, `../../resources/icon.${ext}`)
  }

  function getIconsDir(): string {
    return app.isPackaged
      ? join(process.resourcesPath, 'icons')
      : join(__dirname, '../../resources/icons')
  }

  function createTrayIcon(): Electron.NativeImage {
    if (process.platform === 'win32') {
      return createWindowsTrayIcon(nativeImage, join(getIconsDir(), 'tray'))
    }

    if (process.platform === 'darwin') {
      // Build a multi-resolution image so the icon is sharp on Retina displays.
      // Uses pre-rendered 16×16 (@1x) and 32×32 (@2x) PNGs instead of
      // down-scaling the 1024×1024 app icon at runtime.
      const dir = getIconsDir()
      const trayIcon = nativeImage.createEmpty()
      trayIcon.addRepresentation({
        scaleFactor: 1.0,
        width: 16,
        height: 16,
        buffer: readFileSync(join(dir, '16x16.png'))
      })
      trayIcon.addRepresentation({
        scaleFactor: 2.0,
        width: 32,
        height: 32,
        buffer: readFileSync(join(dir, '32x32.png'))
      })
      trayIcon.setTemplateImage(true)
      return trayIcon
    }

    // Linux: load the main icon and resize to standard tray size
    const ext = 'png'
    const iconPath = app.isPackaged
      ? join(process.resourcesPath, `icon.${ext}`)
      : join(__dirname, `../../resources/icon.${ext}`)
    return nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
  }

  async function applyAutoLaunch(enabled: boolean): Promise<void> {
    // Only register auto-launch when packaged — in dev mode this would register
    // the bare Electron binary, causing a generic "Getting Started" window on reboot.
    if (!app.isPackaged) return
    if (skipPortableStartup(enabled)) return

    // The app starts without administrator rights, so a per-user entry is enough.
    app.setLoginItemSettings({ openAtLogin: enabled, args: ['--startup'], name: APP_NAME })
  }

  function createTray(): void {
    if (tray) return
    // Elevated Linux GUIs often fall back to XEmbed via xembedsniproxy, which
    // triggers Plasma Wayland "Remote Control" prompts on every tray click (#383).
    if (process.platform === 'linux' && isAdmin()) return

    tray = new Tray(createTrayIcon())
    tray.setToolTip(t('trayTooltip'))

    const contextMenu = Menu.buildFromTemplate([
      {
        label: t('openKudu'),
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show()
            mainWindow.focus()
          } else {
            createWindow()
          }
        }
      },
      { type: 'separator' },
      {
        label: t('quit'),
        click: () => {
          app.quit()
        }
      }
    ])

    tray.setContextMenu(contextMenu)
    tray.on('double-click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show()
        mainWindow.focus()
      } else {
        createWindow()
      }
    })
  }

  /** Rebuild the tray context menu (e.g. after a language change) */
  function rebuildTrayMenu(): void {
    if (!tray) return
    tray.setToolTip(t('trayTooltip'))
    const contextMenu = Menu.buildFromTemplate([
      {
        label: t('openKudu'),
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show()
            mainWindow.focus()
          } else {
            createWindow()
          }
        }
      },
      { type: 'separator' },
      {
        label: t('quit'),
        click: () => {
          app.quit()
        }
      }
    ])
    tray.setContextMenu(contextMenu)
  }

  function destroyTray(): void {
    if (tray) {
      tray.destroy()
      tray = null
    }
  }

  function createWindow(): void {
    const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize
    const defaultWidth = Math.round(screenWidth * 0.75)
    const defaultHeight = Math.round(screenHeight * 0.8)

    // Reopen at the size/position the user left the window at (issue #270).
    const { width, height, x, y, isMaximized } = loadWindowState({
      width: defaultWidth,
      height: defaultHeight
    })

    const icon = nativeImage.createFromPath(getIconPath())

    const webPreferences: Electron.WebPreferences = {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Chromium's renderer sandbox uses Linux namespaces that fail
      // when running as root (e.g. after pkexec relaunch).  The
      // --no-sandbox switch only covers the browser/GPU processes;
      // this flag must also be false to prevent a blank grey window.
      sandbox: !isRoot
    }

    mainWindow = new BrowserWindow({
      width,
      height,
      // Omitted when no saved position survived validation, so Electron centres.
      ...(x !== undefined && y !== undefined ? { x, y } : {}),
      minWidth: MIN_WINDOW_WIDTH,
      minHeight: MIN_WINDOW_HEIGHT,
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
      ...(process.platform !== 'darwin'
        ? {
            titleBarOverlay: {
              color: '#00000000',
              symbolColor: '#edf3ef',
              height: 48
            }
          }
        : {}),
      ...(process.platform === 'win32' ? { backgroundMaterial: 'mica' as const } : {}),
      roundedCorners: true,
      backgroundColor: process.platform === 'win32' ? '#00000000' : '#101713',
      icon,
      show: false,
      webPreferences
    })

    if (process.platform === 'win32') {
      // Respect the user's Windows accent preference for the native active-window border.
      mainWindow.setAccentColor(true)
    }

    // Maximize before first paint so the window never flashes at its restored
    // size; getNormalBounds() keeps the un-maximized geometry for later.
    if (isMaximized) mainWindow.maximize()

    trackWindowState(mainWindow)

    const settings = getSettings()
    // Detect startup launch: --startup flag (Windows Task Scheduler / Linux),
    // or macOS wasOpenedAtLogin (since macOS 13+ drops argv from login items).
    const isStartupLaunch =
      process.argv.includes('--startup') ||
      (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin)

    attachRendererDiagnostics(mainWindow, webPreferences)
    attachCopyContextMenu(mainWindow)

    mainWindow.on('ready-to-show', () => {
      // If launched at startup with minimize-to-tray, stay hidden — only when a
      // tray exists to restore the window (elevated Linux skips the tray, #383).
      if (isStartupLaunch && settings.minimizeToTray && tray) {
        // Don't show — just sit in tray
      } else {
        mainWindow?.show()
      }
    })

    // Intercept close to minimize to tray if enabled
    mainWindow.on('close', (e) => {
      if (isQuitting) return
      const currentSettings = getSettings()
      if (currentSettings.minimizeToTray && tray && mainWindow && !mainWindow.isDestroyed()) {
        e.preventDefault()
        mainWindow.hide()
      }
    })

    mainWindow.webContents.setWindowOpenHandler((details) => {
      // Only allow opening HTTPS URLs externally
      try {
        const url = new URL(details.url)
        if (url.protocol === 'https:') {
          shell.openExternal(details.url)
        }
      } catch {
        // Invalid URL, ignore
      }
      return { action: 'deny' }
    })

    // Register IPC handlers only once to avoid stacking on window recreation
    if (!ipcRegistered) {
      // Window control IPC — use current mainWindow reference
      ipcMain.on(IPC.WINDOW_MINIMIZE, () => mainWindow?.minimize())
      ipcMain.on(IPC.WINDOW_MAXIMIZE, () => {
        if (mainWindow?.isMaximized()) {
          mainWindow.unmaximize()
        } else {
          mainWindow?.maximize()
        }
      })
      ipcMain.on(IPC.WINDOW_CLOSE, () => mainWindow?.close())
      ipcMain.on(IPC.WINDOW_SET_CHROME_THEME, (_event, theme: unknown) => {
        if (process.platform === 'darwin' || (theme !== 'light' && theme !== 'dark')) return
        mainWindow?.setTitleBarOverlay({
          color: '#00000000',
          symbolColor: theme === 'light' ? '#17372f' : '#edf3ef',
          height: 48
        })
      })

      // Register all IPC handlers (pass getter so handlers always use current window)
      registerCleanerIpc(() => mainWindow)

      ipcRegistered = true
    }

    // Load the app
    if (process.env['ELECTRON_RENDERER_URL']) {
      mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
    } else {
      mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
    }
  }

  app.on('second-instance', (_event, _argv, _folder, data) => {
    // Electron may reorder the list it passes, so the second copy sends its own.
    requestFolderAnalysis((data as { argv?: string[] } | null)?.argv ?? [], mainWindow)
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      if (!mainWindow.isVisible()) mainWindow.show()
      mainWindow.focus()
    } else if (app.isReady()) {
      // Kept running for schedules with its window closed.
      createWindow()
    }
  })

  app.whenReady().then(() => {
    // On macOS, ensure the Dock icon is visible.  When relaunched as root
    // via osascript the binary is executed directly (not through `open` /
    // LaunchServices), so the Dock icon won't appear automatically.
    if (process.platform === 'darwin' && app.dock) {
      app.dock.show()
    }

    // Ensure an Edit menu exists so clipboard shortcuts (Cmd+C/V/X on macOS,
    // Ctrl+C/V/X elsewhere) work in the frameless window.  On macOS Cmd+V
    // relies on an Edit menu with the paste role — without an explicit menu
    // the shortcuts break when the app is relaunched as root.
    // We preserve the default appMenu role so Cmd+Q, Cmd+H, About, etc. stay.
    const appMenu = Menu.buildFromTemplate([
      { role: 'appMenu' },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' }
        ]
      }
    ])
    Menu.setApplicationMenu(appMenu)

    const settings = getSettings()

    // Apply auto-launch setting
    applyAutoLaunch(settings.runAtStartup).catch((err) => {
      console.error('Failed to configure auto-launch:', err)
    })

    // Create tray if minimize-to-tray is enabled or any schedule is active
    if (settings.minimizeToTray || settings.schedules.some((s) => s.enabled)) {
      createTray()
    }

    createWindow()

    // Initialize auto-updater
    initAutoUpdater()

    // Start the scheduled scan checker
    startScheduler(() => mainWindow)
    startStorageHistory()

    // Start cloud agent if linked
    if (settings.cloud.apiKey) {
      cloudAgent.start()
    }

    // Listen for settings changes to update auto-launch and tray
    ipcMain.handle(IPC.SETTINGS_APPLY_STARTUP, async (_event, enabled: boolean) => {
      await applyAutoLaunch(enabled)
    })

    ipcMain.on(IPC.SETTINGS_APPLY_TRAY, (_event, enabled: boolean) => {
      if (enabled) {
        createTray()
      } else if (!getSettings().schedules.some((s) => s.enabled)) {
        destroyTray()
      }
    })

    // Rebuild tray menu when language changes so labels update immediately
    app.on('kudu:language-changed' as any, () => {
      rebuildTrayMenu()
    })

    // IPC to get next scan time for the UI
    ipcMain.handle(IPC.SCHEDULE_NEXT_SCAN, () => {
      const s = getSettings()
      const next = getNextScanTime(s)
      return next ? next.toISOString() : null
    })

    // Handle scheduled scan completion notification from renderer
    ipcMain.on(IPC.SCHEDULE_SCAN_COMPLETE, (_event, totalSize: number, itemCount: number) => {
      notifyScheduledScanComplete(totalSize, itemCount)
    })

    ipcMain.handle(IPC.SCHEDULE_AUTHORIZE, (_event, id: unknown, runId: unknown) =>
      authorizeScheduleStep(id, runId)
    )
    ipcMain.handle(IPC.SCHEDULE_RUN_ACK, (_event, id: unknown, runId: unknown) =>
      acknowledgeScheduleRun(id, runId)
    )
    ipcMain.handle(IPC.SCHEDULE_RUNTIME, () => getScheduleRuntime())
    ipcMain.handle(IPC.SCHEDULE_RUN_NOW, (_event, id: unknown) =>
      runScheduleNow(() => mainWindow, id)
    )
    // Handle multi-schedule run completion
    const VALID_RUN_STATUSES = new Set([
      'success',
      'partial',
      'failed',
      'never',
      'skipped',
      'deferred'
    ])
    ipcMain.handle(
      IPC.SCHEDULE_RUN_COMPLETE,
      (_event, scheduleId: unknown, status: unknown, runId: unknown) => {
        if (typeof scheduleId !== 'string' || typeof status !== 'string') return
        if (!VALID_RUN_STATUSES.has(status)) return
        if (typeof runId === 'string')
          return completeScheduleRun(
            scheduleId,
            status as 'success' | 'partial' | 'failed' | 'never' | 'skipped' | 'deferred',
            runId
          )
      }
    )

    app.on('activate', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        // Window exists but may be hidden (minimize-to-tray) — restore it
        mainWindow.show()
        mainWindow.focus()
      } else if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    const settings = getSettings()
    // Stay alive for schedules even without a tray (elevated Linux skips tray).
    // Minimize-to-tray alone must not keep a headless process when tray is missing.
    const trayActive = tray != null
    if ((trayActive && settings.minimizeToTray) || settings.schedules.some((s) => s.enabled)) {
      // Stay alive for tray and/or background schedules
      return
    }
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })

  // On macOS, autoUpdater.quitAndInstall() closes all windows *before* emitting
  // before-quit, so mark quitting from this earlier signal too
  // 'before-quit-for-update' isn't in Electron's typed event map
  const appEvents = app as unknown as NodeJS.EventEmitter
  appEvents.on('before-quit-for-update', () => {
    isQuitting = true
  })

  app.on('before-quit', () => {
    isQuitting = true
    stopScheduler()
    stopStorageHistory()
    cloudAgent.stop()
    // Kill any active child processes (reg.exe, cmd.exe, etc.) to prevent orphans
    killAllChildren()
  })
} // end initGui
