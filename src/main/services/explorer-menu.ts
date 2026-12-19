/*
 * The "Analyze with Tidy Drive" entry that the installer adds to File Explorer
 * (`resources/installer.nsh`) starts the app with `--analyze=<folder>`.
 */
import { statSync } from 'fs'
import { isAbsolute, resolve } from 'path'

const FLAG = '--analyze='

/** A folder on this PC as a full path, or null. A network path is not even looked at. */
export function localFolder(path: unknown): string | null {
  if (typeof path !== 'string' || !isAbsolute(path) || /^[\\/]{2}/.test(path)) return null
  try {
    const full = resolve(path)
    return statSync(full).isDirectory() ? full : null
  } catch {
    return null
  }
}

/** The folder the menu entry asked to have analyzed, if any. */
export function analyzeArgument(argv: readonly string[]): string | null {
  const value = argv.find((arg) => arg.startsWith(FLAG))?.slice(FLAG.length)
  // For a drive the menu passes "--analyze=C:\", and Windows reads that last \" as a quote.
  return localFolder(value?.replace(/"$/, '\\'))
}
