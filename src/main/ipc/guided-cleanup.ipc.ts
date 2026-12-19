import { ipcMain, shell } from 'electron'
import { IPC } from '../../shared/channels'
import type { GuidedProgress } from '../../shared/guided-types'
import { recordCleanup } from '../guided/receipt'
import { createGuidedSession } from '../guided/session'
import { cleanupDepsForThisPc, factsForThisPc, scanThisPc } from '../guided/system'
import { logError } from '../services/logger'
import { runGuidedScheduleStep } from '../services/scheduler'
import type { WindowGetter } from './index'

export function registerGuidedCleanupIpc(getWindow: WindowGetter): void {
  const session = createGuidedSession(
    {
      scan: scanThisPc,
      facts: () => factsForThisPc(),
      cleanupDeps: cleanupDepsForThisPc,
      record: recordCleanup
    },
    logError
  )
  const report = (progress: GuidedProgress): void => {
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send(IPC.GUIDED_PROGRESS, progress)
  }
  ipcMain.handle(IPC.GUIDED_SCAN, (_event, drive) => session.scan(drive, report))
  ipcMain.handle(IPC.GUIDED_CHECK, (_event, ids) => session.check(ids))
  ipcMain.handle(IPC.GUIDED_CLEAN, (_event, request) => session.clean(request, report))
  ipcMain.handle(IPC.GUIDED_CANCEL, () => session.cancel())
  // The same session, so a scheduled run and the page can never delete at once.
  ipcMain.handle(IPC.SCHEDULE_GUIDED, (_event, id: unknown, runId: unknown) =>
    runGuidedScheduleStep(id, runId, session)
  )
  // A fixed address: Windows' own page for removing programs.
  ipcMain.handle(IPC.GUIDED_OPEN_UNINSTALL, () => shell.openExternal('ms-settings:appsfeatures'))
}
