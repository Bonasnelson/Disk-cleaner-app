// Test helper: folder links in both forms Windows stores, for made-up folders only.
import { execFileSync, spawnSync } from 'child_process'
import { readdirSync, rmdirSync, rmSync, symlinkSync, unlinkSync } from 'fs'
import { join, parse, resolve } from 'path'

export const LINK_FORMS = ['drive-letter', 'volume'] as const
export type LinkForm = (typeof LINK_FORMS)[number]
const volumes = new Map<string, string>()

/** A junction at `link` leading to `target`. Node can only make the drive-letter form. */
export function makeJunction(target: string, link: string, form: LinkForm): void {
  if (form === 'drive-letter') {
    symlinkSync(target, link, 'junction')
    return
  }
  const full = resolve(target)
  const { root } = parse(full)
  let volume = volumes.get(root)
  if (!volume) {
    volume = execFileSync('mountvol', [root, '/L']).toString().trim()
    volumes.set(root, volume)
  }
  execFileSync('cmd', ['/c', 'mklink', '/J', resolve(link), volume + full.slice(root.length)], {
    stdio: 'ignore'
  })
}

/**
 * Delete a made-up folder, links first: a volume junction whose target has already gone
 * looks missing to Node's recursive rm, which then cannot empty the folder.
 */
export function removeMadeUp(root: string): void {
  const unlink = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isSymbolicLink()) removeLink(path)
      else if (entry.isDirectory()) unlink(path)
    }
  }
  unlink(root)
  rmSync(root, { recursive: true, force: true })
}

function removeLink(path: string): void {
  try {
    rmdirSync(path)
  } catch {
    unlinkSync(path)
  }
}

/** The 8.3 name of a path, or the path itself where the drive does not make them. */
export function shortName(path: string): string {
  return spawnSync('cmd', ['/d', '/s', '/c', `"for %I in ("${path}") do @echo %~sI"`], {
    windowsVerbatimArguments: true
  })
    .stdout.toString()
    .trim()
}
