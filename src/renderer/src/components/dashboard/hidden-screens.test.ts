import { describe, expect, it } from 'vitest'
import type { PlatformInfo } from '@shared/types'
import { getGoalTools, type DashboardGoal } from './simple-dashboard-tools'

const info: PlatformInfo = {
  platform: 'win32',
  features: {
    registry: true,
    debloater: true,
    drivers: true,
    restorePoint: true,
    bootTrace: true,
    gameMode: true,
    firewallAudit: true,
    contextMenu: true
  }
}

describe('dashboard tools while the cloud is off', () => {
  it('does not offer screens that need the cloud', () => {
    const goals: DashboardGoal[] = ['space', 'speed', 'protection']
    const paths = goals.flatMap((goal) => getGoalTools(goal, info).map((tool) => tool.path))
    for (const hidden of [
      '/cve',
      '/threat-monitor',
      '/breach-monitor',
      '/performance-diagnostics'
    ]) {
      expect(paths).not.toContain(hidden)
    }
    expect(paths).toContain('/malware')
  })
})
