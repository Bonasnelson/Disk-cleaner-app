import { open, readdir, readFile, stat } from 'fs/promises'
import { basename, join } from 'path'
import type { GuidedItem } from '../../../shared/guided-types'
import { measureItem, onDrive } from './measure'

export interface SessionOptions {
  env: NodeJS.ProcessEnv
  drive: string
  now: number
  signal?: AbortSignal
}

interface Session {
  kind: 'ai-claude' | 'ai-codex' | 'ai-copilot' | 'ai-temp'
  /** The first path names the row; the rest go with it. */
  paths: string[]
  name: string
  project?: string
}

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
// A session still being written is in use even when no file of it is held open.
const IN_USE_FOR = 60 * 60 * 1000
const CHUNK = 64 * 1024
const NAME_LENGTH = 60

/** Saved sessions and temporary folders of AI coding tools, and the projects they name. */
export async function aiSessions(
  options: SessionOptions
): Promise<{ items: GuidedItem[]; projects: string[] }> {
  const home = options.env.USERPROFILE ?? ''
  const temporary = await temporaryFolders(options.env)
  const sessions = [
    ...(await claude(options.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), temporary)),
    ...(await codex(options.env.CODEX_HOME || join(home, '.codex'))),
    ...(await copilot(options.env.COPILOT_HOME || join(home, '.copilot'))),
    // Whatever the saved sessions did not claim.
    ...[...temporary].map(([id, paths]): Session => ({
      kind: 'ai-temp',
      paths,
      name: id.slice(0, 8)
    }))
  ]

  const items: GuidedItem[] = []
  for (const session of sessions) {
    options.signal?.throwIfAborted()
    if (!onDrive(session.paths[0], options.drive)) continue
    const item = await measureItem(
      session.paths,
      { name: session.name, category: 'ai-sessions', kind: session.kind, risk: 'check' },
      options.signal
    )
    if (!item) continue
    if (options.now - item.lastChanged < IN_USE_FOR) item.risk = 'keep'
    items.push(item)
  }
  const projects = sessions.flatMap((session) => (session.project ? [session.project] : []))
  return { items, projects: [...new Set(projects)] }
}

async function list(folder: string) {
  try {
    return await readdir(folder, { withFileTypes: true })
  } catch {
    return []
  }
}

async function folders(folder: string): Promise<string[]> {
  return (await list(folder))
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(folder, entry.name))
}

/** Per-session folders under the temp folder, by session id. */
async function temporaryFolders(env: NodeJS.ProcessEnv): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>()
  if (!env.TEMP) return found
  for (const group of await folders(join(env.TEMP, 'claude'))) {
    const scratch = basename(group) === 's'
    for (const folder of await folders(group)) {
      const id = basename(folder)
      if (scratch ? !/^\d+$/.test(id) : !ID.test(id)) continue
      found.set(id, [...(found.get(id) ?? []), folder])
    }
  }
  return found
}

async function claude(base: string, temporary: Map<string, string[]>): Promise<Session[]> {
  const sessions: Session[] = []
  for (const project of await folders(join(base, 'projects'))) {
    const entries = await list(project)
    for (const entry of entries) {
      // Only transcripts are sessions; the same folder holds the tool's memory notes.
      const id = entry.name.replace(/\.jsonl$/i, '')
      if (!entry.isFile() || id === entry.name || !ID.test(id)) continue
      const paths = [join(project, entry.name)]
      if (entries.some((other) => other.isDirectory() && other.name === id))
        paths.push(join(project, id))
      paths.push(...(temporary.get(id) ?? []))
      temporary.delete(id)

      const { head, tail } = await ends(paths[0])
      const cwd = lastValue(head, 'cwd')
      sessions.push({
        kind: 'ai-claude',
        paths,
        project: cwd,
        name: shorten(
          lastValue(tail, 'aiTitle') ??
            lastValue(head, 'aiTitle') ??
            firstPrompt(head) ??
            (cwd ? basename(cwd) : id.slice(0, 8))
        )
      })
    }
  }
  return sessions
}

async function codex(base: string): Promise<Session[]> {
  const days = [join(base, 'sessions')]
  for (let level = 0; level < 3; level++) {
    const next = await Promise.all(days.splice(0).map(folders))
    days.push(...next.flat())
  }
  const sessions: Session[] = []
  for (const folder of [...days, join(base, 'archived_sessions')]) {
    for (const entry of await list(folder)) {
      if (!entry.isFile() || !/^rollout-.*\.jsonl(\.zst)?$/i.test(entry.name)) continue
      const path = join(folder, entry.name)
      const cwd = lastValue((await ends(path)).head, 'cwd')
      sessions.push({
        kind: 'ai-codex',
        paths: [path],
        project: cwd,
        name: shorten(cwd ? basename(cwd) : entry.name)
      })
    }
  }
  return sessions
}

async function copilot(base: string): Promise<Session[]> {
  const sessions: Session[] = []
  for (const folder of await folders(join(base, 'session-state'))) {
    let workspace: string
    try {
      workspace = await readFile(join(folder, 'workspace.yaml'), 'utf-8')
    } catch {
      continue
    }
    const value = (key: string): string | undefined =>
      workspace
        .match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm'))?.[1]
        .trim()
        .replace(/^(["'])(.*)\1$/, '$2') || undefined
    const cwd = value('cwd')
    sessions.push({
      kind: 'ai-copilot',
      paths: [folder],
      project: cwd,
      name: shorten(value('name') ?? (cwd ? basename(cwd) : basename(folder).slice(0, 8)))
    })
  }
  return sessions
}

/** The start and end of a transcript, which can be many megabytes long. */
async function ends(path: string): Promise<{ head: string; tail: string }> {
  try {
    const { size } = await stat(path)
    const file = await open(path, 'r')
    try {
      const chunk = async (position: number): Promise<string> => {
        const buffer = Buffer.alloc(CHUNK)
        const { bytesRead } = await file.read(buffer, 0, CHUNK, position)
        return buffer.toString('utf-8', 0, bytesRead)
      }
      const head = await chunk(0)
      return { head, tail: size > CHUNK ? await chunk(size - CHUNK) : head }
    } finally {
      await file.close()
    }
  } catch {
    return { head: '', tail: '' }
  }
}

/** The last `"key":"value"` in the text; a regex copes with lines cut off by the chunk. */
function lastValue(text: string, key: string): string | undefined {
  const matches = [...text.matchAll(new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`, 'g'))]
  const last = matches.at(-1)?.[1]
  return last ? (JSON.parse(last) as string) || undefined : undefined
}

function firstPrompt(head: string): string | undefined {
  for (const line of head.split('\n')) {
    let record: { type?: string; message?: { content?: unknown } }
    try {
      record = JSON.parse(line)
    } catch {
      continue
    }
    if (record?.type !== 'user') continue
    const content = record.message?.content
    const text: unknown = Array.isArray(content) ? content[0]?.text : content
    // Text in angle brackets is added by the tool, not typed.
    if (typeof text === 'string' && text.trim() && !text.startsWith('<')) return text
  }
  return undefined
}

function shorten(name: string): string {
  const line = name.replace(/\s+/g, ' ').trim()
  return line.length > NAME_LENGTH ? `${line.slice(0, NAME_LENGTH - 1)}…` : line
}
