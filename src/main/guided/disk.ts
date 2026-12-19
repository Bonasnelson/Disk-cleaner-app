import * as promises from 'fs/promises'

// Electron's own fs presents an .asar archive as a folder. A cleaner has to see
// and remove the file itself.
export const disk: typeof promises = process.versions.electron
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports -- only exists inside Electron
    require('original-fs').promises
  : promises
