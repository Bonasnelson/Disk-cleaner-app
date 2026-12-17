import { lstat, readdir, readFile } from 'fs/promises'
import { join, resolve } from 'path'
import { fileURLToPath } from 'url'
import type { GuidedItem } from '../../../shared/guided-types'
import { isWithin } from '../protected-paths'
import type { Inventory } from './inventory'
import { measureItem, onDrive } from './measure'

type Language = 'python' | 'java' | 'node'

interface Runtime {
  language: Language
  version: string
  path: string
}

export interface RuntimeOptions {
  env: NodeJS.ProcessEnv
  drive: string
  pythons: Inventory['pythons']
  programs: Array<{ displayName: string; displayVersion: string; installLocation: string }>
  /** Folders to look in for files that name a version. */
  projects: string[]
  signal?: AbortSignal
  onProgress?: (path: string) => void
}

const TITLES: Record<Language, string> = { python: 'Python', java: 'Java', node: 'Node.js' }
const VERSION_FILES: Record<Language, string[]> = {
  python: ['.python-version'],
  java: ['.java-version'],
  node: ['.nvmrc', '.node-version']
}
const JAVA_HOMES = ['Java', 'Eclipse Adoptium', 'Amazon Corretto', 'Zulu', 'Microsoft']

/** Each installed Python, Java and Node.js, with the projects that ask for it. */
export async function installedRuntimes(options: RuntimeOptions): Promise<GuidedItem[]> {
  const found = new Map<string, Runtime>()
  for (const runtime of [
    ...options.pythons.map((python) => ({ language: 'python' as const, ...python })),
    ...(await javaInstalls(options)),
    ...(await nodeInstalls(options))
  ]) {
    const path = resolve(join(runtime.path, '.'))
    if (onDrive(path, options.drive)) found.set(path.toLowerCase(), { ...runtime, path })
  }

  const projects = await Promise.all(options.projects.map(wantedBy))
  const items: GuidedItem[] = []
  for (const { language, version, path } of found.values()) {
    options.signal?.throwIfAborted()
    options.onProgress?.(path)
    const item = await measureItem(
      [path],
      {
        name: `${TITLES[language]} ${version}`.trim(),
        category: 'runtimes',
        kind: `runtime-${language}`,
        risk: 'keep'
      },
      options.signal
    )
    if (!item) continue
    item.installed = (await lstat(path)).birthtimeMs
    item.usedBy = projects
      .filter(
        (project) =>
          (language === 'python' && project.homes.some((home) => isWithin(home, path))) ||
          project.versions[language].some(
            (wanted) => version === wanted || version.startsWith(`${wanted}.`)
          )
      )
      .map((project) => project.folder)
    items.push(item)
  }
  return items
}

async function subfolders(folder: string): Promise<string[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => join(folder, entry.name))
  } catch {
    return []
  }
}

async function text(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf-8')
  } catch {
    return ''
  }
}

async function javaInstalls({ env, programs }: RuntimeOptions): Promise<Runtime[]> {
  const candidates = [
    env.JAVA_HOME,
    ...programs.map((program) => program.installLocation),
    ...(env.USERPROFILE ? await subfolders(join(env.USERPROFILE, '.jdks')) : [])
  ]
  for (const vendor of JAVA_HOMES) {
    if (env.ProgramFiles) candidates.push(...(await subfolders(join(env.ProgramFiles, vendor))))
  }
  const installs: Runtime[] = []
  for (const path of candidates) {
    if (!path) continue
    // Every JDK since 9 describes itself in a `release` file.
    const version = (await text(join(path, 'release'))).match(/^JAVA_VERSION="([^"]+)"/m)?.[1]
    if (version) installs.push({ language: 'java', version, path })
  }
  return installs
}

async function nodeInstalls({ env, programs }: RuntimeOptions): Promise<Runtime[]> {
  const installs: Runtime[] = []
  const add = async (path: string, version: string): Promise<void> => {
    try {
      await lstat(join(path, 'node.exe'))
      installs.push({ language: 'node', version, path })
    } catch {
      // Not a Node.js folder.
    }
  }
  if (env.ProgramFiles) {
    const main = programs.find((program) => program.displayName === 'Node.js')
    await add(join(env.ProgramFiles, 'nodejs'), main?.displayVersion ?? '')
  }
  const managed = [
    env.NVM_HOME,
    env.APPDATA && join(env.APPDATA, 'fnm', 'node-versions'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Volta', 'tools', 'image', 'node')
  ]
  for (const manager of managed) {
    if (!manager) continue
    for (const folder of await subfolders(manager)) {
      const version = folder.match(/\\v?(\d+\.\d+\.\d+)$/)?.[1]
      if (!version) continue
      await add(folder, version)
      await add(join(folder, 'installation'), version)
    }
  }
  return installs
}

/** The versions and virtual environments a project folder records. */
async function wantedBy(
  folder: string
): Promise<{ folder: string; homes: string[]; versions: Record<Language, string[]> }> {
  const versions: Record<Language, string[]> = { python: [], java: [], node: [] }
  for (const language of Object.keys(VERSION_FILES) as Language[]) {
    for (const file of VERSION_FILES[language]) {
      const first = (await text(join(folder, file))).split(/\r?\n/)[0]
      const version = first.trim().replace(/^(v|python-)/i, '')
      if (/^\d+(\.\d+)*$/.test(version)) versions[language].push(version)
    }
  }
  const homes: string[] = []
  for (const environment of ['.venv', 'venv']) {
    const home = (await text(join(folder, environment, 'pyvenv.cfg'))).match(/^home\s*=\s*(.+)$/m)
    if (home) homes.push(home[1].trim())
  }
  return { folder, homes, versions }
}

/** Folders the editors have opened. Network and remote workspaces are skipped. */
export async function editorProjects(env: NodeJS.ProcessEnv): Promise<string[]> {
  const projects = new Set<string>()
  if (!env.APPDATA) return []
  for (const editor of ['Code', 'Code - Insiders', 'Cursor']) {
    for (const folder of await subfolders(join(env.APPDATA, editor, 'User', 'workspaceStorage'))) {
      try {
        const { folder: uri } = JSON.parse(await text(join(folder, 'workspace.json')))
        const path = fileURLToPath(uri)
        if (/^[a-z]:\\/i.test(path)) projects.add(path.charAt(0).toUpperCase() + path.slice(1))
      } catch {
        // No folder recorded, or not one on this PC.
      }
    }
  }
  return [...projects]
}
