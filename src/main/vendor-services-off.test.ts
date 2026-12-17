import { readFileSync } from 'fs'
import { resolve } from 'path'
import { load } from 'js-yaml'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const updater = vi.hoisted(() => ({
  autoDownload: false,
  autoInstallOnAppQuit: false,
  on: vi.fn(),
  checkForUpdates: vi.fn(async () => {}),
  downloadUpdate: vi.fn(async () => {}),
  quitAndInstall: vi.fn()
}))
vi.mock('electron-updater', () => ({ autoUpdater: updater }))
vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: () => 'unused', getVersion: () => '0.0.0' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {},
  dialog: {},
  shell: {},
  ipcMain: {},
  nativeImage: {},
  safeStorage: {},
  powerMonitor: {}
}))
vi.mock('./services/settings-store', () => ({
  getSettings: () => ({
    autoUpdate: true,
    autoRestart: true,
    updateCheckIntervalHours: 1,
    cloud: { apiKey: 'linked-key-0123456789' }
  }),
  setSettings: vi.fn(),
  getMachineId: () => 'device'
}))

const fetchMock = vi.fn()

describe('vendor services are off', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', fetchMock)
    Object.defineProperty(process, 'resourcesPath', { value: 'resources', configurable: true })
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('never checks for, downloads or installs an update', async () => {
    const u = await import('./services/auto-updater')
    u.initAutoUpdater()
    await u.checkForUpdates()
    await u.downloadUpdate()
    u.installUpdate()
    await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000)
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('never links or starts the cloud agent', async () => {
    const { cloudAgent } = await import('./services/cloud-agent')
    await cloudAgent.start()
    await cloudAgent.reconnect()
    const linked = await cloudAgent.link('linked-key-0123456789')
    expect(linked.success).toBe(false)
    expect(cloudAgent.getStatus().status).toBe('dormant')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never downloads malware rules', async () => {
    const rules = await import('./services/yara-rules-store')
    expect((await rules.fetchAndCacheRules('https://example.invalid/rules')).success).toBe(false)
    rules.startPeriodicRuleChecks('https://example.invalid', () => {})
    await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000)
    rules.stopPeriodicRuleChecks()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never calls the cloud diagnostics service', async () => {
    const { diagnosticsRequest } = await import('./services/diagnostics-cloud')
    await expect(diagnosticsRequest('GET', 'capabilities')).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('has no publish target in the packaged app', () => {
    const config = load(
      readFileSync(resolve(__dirname, '../../electron-builder.yml'), 'utf8')
    ) as Record<string, unknown>
    expect(config.publish).toBeNull()
  })
})
