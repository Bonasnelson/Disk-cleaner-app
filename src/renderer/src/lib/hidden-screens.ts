import { FEATURES } from '@shared/features'

const CLOUD_SCREENS = [
  '/threat-monitor',
  '/cve',
  '/breach-monitor',
  '/performance-diagnostics',
  '/cloud'
]

/** Screens that need the vendor's cloud are hidden while it is off. */
export const isHiddenScreen = (path: string): boolean =>
  !FEATURES.cloud && CLOUD_SCREENS.includes(path)
