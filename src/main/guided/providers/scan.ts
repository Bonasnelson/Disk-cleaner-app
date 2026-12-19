import { lstat, readdir } from 'fs/promises'
import { basename, isAbsolute, join, resolve } from 'path'
import type { GuidedCategory, GuidedItem } from '../../../shared/guided-types'
import { linkAtOrAbove } from '../../services/links'
import { findSteamLibraries, readSteamGameName } from '../../services/steam-shader-cache'
import { mentions, type Reference } from '../checks'
import { LOCATIONS, type Location } from './locations'
import { measureItem, onDrive } from './measure'

export interface ScanOptions {
  env: NodeJS.ProcessEnv
  /** Drive letter the user chose. */
  drive: string
  downloads: string
  references: Reference[] | null
  recycleBin: (drive: string) => Promise<{ count: number; size: number }>
  signal?: AbortSignal
  onProgress?: (path: string) => void
}

interface Candidate {
  path: string
  location: Pick<
    Location,
    'kind' | 'category' | 'risk' | 'name' | 'needsAdmin' | 'rebuildableCache'
  >
}

const ORDER: GuidedCategory[] = [
  'updates',
  'developer',
  'caches',
  'installers',
  'leftovers',
  'ai-sessions',
  'recycle-bin',
  'programs',
  'runtimes'
]

/** The order rows are reviewed in: by kind of thing, largest first. */
export function inReviewOrder(items: GuidedItem[]): GuidedItem[] {
  return items.sort(
    (a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category) || b.size - a.size
  )
}

export async function scanLocations(options: ScanOptions): Promise<GuidedItem[]> {
  const drive = options.drive.charAt(0).toUpperCase()
  const found = new Map<string, GuidedItem>()
  const candidates = [...(await fromTable(options)), ...(await steamShaderCaches(options.env))]
  for (const { path, location } of candidates) {
    options.signal?.throwIfAborted()
    if (!onDrive(path, drive) || found.has(path.toLowerCase())) continue
    options.onProgress?.(path)
    const item = await measureItem(
      [path],
      {
        name: location.name ?? basename(path),
        category: location.category,
        kind: location.kind,
        risk: location.risk,
        needsAdmin: !!location.needsAdmin,
        rebuildableCache: !!location.rebuildableCache
      },
      options.signal
    )
    if (item) found.set(item.id, item)
  }

  const items = [...found.values()]
  const bin = await options.recycleBin(drive)
  if (bin.count > 0) items.push(recycleBinItem(drive, bin.size))
  return inReviewOrder(items)
}

function recycleBinItem(drive: string, size: number): GuidedItem {
  return {
    id: `recycle-bin:${drive.toLowerCase()}`,
    path: `${drive}:\\$Recycle.Bin`,
    name: `${drive}:`,
    category: 'recycle-bin',
    kind: 'recycle-bin',
    risk: 'check',
    size,
    lastChanged: 0,
    needsAdmin: false,
    rebuildableCache: false,
    complete: true
  }
}

/** Fill in `%NAME%`; a location with an unknown name does not exist on this PC. */
function locationPath(location: Location, options: ScanOptions): string | null {
  const override = location.override && options.env[location.override.variable]
  if (override && isAbsolute(override)) return join(override, location.override?.below ?? '')
  let known = true
  const path = location.path.replace(/%([^%]+)%/g, (_match, name: string) => {
    const value = name === 'DOWNLOADS' ? options.downloads : options.env[name]
    if (!value) known = false
    return value ?? ''
  })
  return known ? resolve(join(path, '.')) : null
}

async function fromTable(options: ScanOptions): Promise<Candidate[]> {
  const candidates: Candidate[] = []
  for (const location of LOCATIONS) {
    options.signal?.throwIfAborted()
    const base = locationPath(location, options)
    if (!base) continue
    for (const path of await rowPaths(base, location)) {
      const used = options.references?.some((reference) => mentions(reference.text, path))
      if (!location.onlyUnreferenced || !used) candidates.push({ path, location })
    }
  }
  return candidates
}

/** The location itself, or its matching children. Links are never listed. */
async function rowPaths(base: string, location: Location): Promise<string[]> {
  try {
    if (!(await lstat(base)).isDirectory() || (await linkAtOrAbove(base))) return []
    if (!location.folders && !location.files) return [base]
    const entries = await readdir(base, { withFileTypes: true })
    return entries
      .filter(
        (entry) =>
          (entry.isDirectory() && location.folders?.test(entry.name)) ||
          (entry.isFile() && location.files?.test(entry.name))
      )
      .map((entry) => join(base, entry.name))
  } catch {
    return []
  }
}

async function steamShaderCaches(env: NodeJS.ProcessEnv): Promise<Candidate[]> {
  const roots = [env['ProgramFiles(x86)'], env.ProgramFiles]
    .filter((folder): folder is string => !!folder)
    .map((folder) => join(folder, 'Steam'))
  const candidates: Candidate[] = []
  for (const apps of await findSteamLibraries(roots, [])) {
    const shaders = join(apps, 'shadercache')
    const games = await rowPaths(shaders, { folders: /^\d+$/ } as Location)
    for (const path of games) {
      const id = basename(path)
      candidates.push({
        path,
        location: {
          kind: 'game-shader-cache',
          category: 'caches',
          risk: 'safe',
          name: (await readSteamGameName(apps, id, [])) ?? `Game ${id}`,
          rebuildableCache: true
        }
      })
    }
  }
  return candidates
}
