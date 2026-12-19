import { open, readdir, stat } from 'fs/promises'
import { join } from 'path'
import { fileURLToPath } from 'url'

export interface Session {
  kind:
    | 'ai-claude'
    | 'ai-codex'
    | 'ai-copilot'
    | 'ai-temp'
    | 'ai-vscode'
    | 'ai-cline'
    | 'ai-roo'
    | 'ai-kilo'
    | 'ai-continue'
    | 'ai-gemini'
    | 'ai-windsurf'
    | 'ai-cursor'
    | 'ai-ollama'
    | 'ai-opencode'
  /** The first path names the row; the rest go with it. */
  paths: string[]
  /** Without one, the row is named by the date it last changed. */
  name?: string
  project?: string
  /** One file holding every chat: its size is shown, and it is never deleted. */
  keep?: boolean
}

const CHUNK = 64 * 1024
const NAME_LENGTH = 60
// The editors the agent extensions install into.
const EDITORS = ['Code', 'Code - Insiders', 'Cursor', 'Windsurf']
const AGENTS = [
  ['ai-cline', 'saoudrizwan.claude-dev'],
  ['ai-roo', 'rooveterinaryinc.roo-cline'],
  ['ai-kilo', 'kilocode.kilo-code']
] as const

export async function list(folder: string) {
  try {
    return await readdir(folder, { withFileTypes: true })
  } catch {
    return []
  }
}

export async function folders(folder: string): Promise<string[]> {
  return (await list(folder))
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(folder, entry.name))
}

async function files(folder: string, name: RegExp): Promise<string[]> {
  return (await list(folder))
    .filter((entry) => entry.isFile() && name.test(entry.name))
    .map((entry) => join(folder, entry.name))
}

/** The start and end of a transcript, which can be many megabytes long. */
export async function ends(path: string): Promise<{ head: string; tail: string }> {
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

/** The strings that follow `before`; a regex copes with lines cut off by the chunk. */
export function quoted(text: string, before: string): string[] {
  const found: string[] = []
  for (const match of text.matchAll(new RegExp(`${before}\\s*("(?:[^"\\\\]|\\\\.)*")`, 'g'))) {
    try {
      const value = JSON.parse(match[1]) as string
      if (value) found.push(value)
    } catch {
      // Not text after all, as in a damaged file.
    }
  }
  return found
}

export function shorten(name: string): string {
  const line = name.replace(/\s+/g, ' ').trim()
  return line.length > NAME_LENGTH ? `${line.slice(0, NAME_LENGTH - 1)}…` : line
}

const named = (name: string | undefined): string | undefined =>
  name ? shorten(name) : undefined

/** A folder as recorded by a tool: a plain path or a file address. */
function localPath(recorded: string | undefined): string | undefined {
  if (!recorded?.startsWith('file:')) return recorded
  try {
    return fileURLToPath(recorded)
  } catch {
    return undefined
  }
}

/** Chats of editors and of tools other than the command-line ones. */
export async function editorSessions(env: NodeJS.ProcessEnv): Promise<Session[]> {
  const home = env.USERPROFILE
  const roaming = env.APPDATA
  return [
    ...(roaming ? await vsCode(roaming) : []),
    ...(roaming ? await agents(roaming) : []),
    ...(home ? await continueDev(env.CONTINUE_GLOBAL_DIR || join(home, '.continue')) : []),
    ...(home ? await gemini(join(home, '.gemini')) : []),
    ...(home ? await windsurf(join(home, '.codeium', 'windsurf')) : []),
    ...(await databases(env))
  ]
}

async function vsCode(roaming: string): Promise<Session[]> {
  const sessions: Session[] = []
  const add = async (folder: string, project?: string): Promise<void> => {
    for (const path of await files(folder, /\.jsonl?$/i)) {
      sessions.push({
        kind: 'ai-vscode',
        paths: [path],
        project,
        name: named(await vsCodeName(path))
      })
    }
  }
  for (const editor of ['Code', 'Code - Insiders']) {
    const user = join(roaming, editor, 'User')
    await add(join(user, 'globalStorage', 'emptyWindowChatSessions'))
    for (const workspace of await folders(join(user, 'workspaceStorage'))) {
      const { head } = await ends(join(workspace, 'workspace.json'))
      await add(join(workspace, 'chatSessions'), localPath(quoted(head, '"folder"\\s*:')[0]))
    }
  }
  return sessions
}

async function vsCodeName(path: string): Promise<string | undefined> {
  const { head, tail } = await ends(path)
  for (const text of [tail, head]) {
    // In a log of changes the title is set by a later line; otherwise it is a field.
    const title =
      quoted(text, '"k"\\s*:\\s*\\["customTitle"\\]\\s*,\\s*"v"\\s*:').at(-1) ??
      quoted(text, '"customTitle"\\s*:').at(-1)
    if (title) return title
  }
  return quoted(head, '"message"\\s*:\\s*\\{\\s*"text"\\s*:')[0]
}

async function agents(roaming: string): Promise<Session[]> {
  const sessions: Session[] = []
  for (const editor of EDITORS) {
    for (const [kind, extension] of AGENTS) {
      const tasks = join(roaming, editor, 'User', 'globalStorage', extension, 'tasks')
      for (const task of await folders(tasks)) {
        const { head } = await ends(join(task, 'ui_messages.json'))
        const history = (await ends(join(task, 'history_item.json'))).head
        sessions.push({
          kind,
          paths: [task],
          project: quoted(history, '"workspace"\\s*:')[0],
          name: named(quoted(head, '"say"\\s*:\\s*"(?:task|text)"\\s*,\\s*"text"\\s*:')[0])
        })
      }
    }
  }
  return sessions
}

async function continueDev(base: string): Promise<Session[]> {
  const sessions: Session[] = []
  for (const path of await files(join(base, 'sessions'), /\.json$/i)) {
    // The index of all sessions, not a session.
    if (path.toLowerCase().endsWith('\\sessions.json')) continue
    const { head, tail } = await ends(path)
    sessions.push({
      kind: 'ai-continue',
      paths: [path],
      project: localPath(
        quoted(head, '"workspaceDirectory"\\s*:')[0] ??
          quoted(tail, '"workspaceDirectory"\\s*:').at(-1)
      ),
      name: named(quoted(head, '"title"\\s*:')[0])
    })
  }
  return sessions
}

async function gemini(base: string): Promise<Session[]> {
  const sessions: Session[] = []
  for (const project of await folders(join(base, 'tmp'))) {
    for (const path of await files(join(project, 'chats'), /\.jsonl?$/i)) {
      const { head } = await ends(path)
      const typed = '"type"\\s*:\\s*"user"\\s*,\\s*"content"\\s*:\\s*(?:\\[\\s*\\{\\s*"text"\\s*:)?'
      sessions.push({ kind: 'ai-gemini', paths: [path], name: named(quoted(head, typed)[0]) })
    }
  }
  return sessions
}

/** Windsurf's conversations are not readable, so each is named by its date. */
async function windsurf(base: string): Promise<Session[]> {
  return (await files(join(base, 'cascade'), /\.pb$/i)).map((path) => ({
    kind: 'ai-windsurf',
    paths: [path]
  }))
}

async function databases(env: NodeJS.ProcessEnv): Promise<Session[]> {
  const at = (root: string | undefined, ...parts: string[]): string | undefined =>
    root ? join(root, ...parts) : undefined
  const known = [
    ['ai-cursor', 'Cursor', at(env.APPDATA, 'Cursor', 'User', 'globalStorage', 'state.vscdb')],
    ['ai-ollama', 'Ollama', at(env.LOCALAPPDATA, 'Ollama', 'db.sqlite')],
    ['ai-opencode', 'opencode', at(env.USERPROFILE, '.local', 'share', 'opencode', 'opencode.db')]
  ] as const
  const sessions: Session[] = []
  for (const [kind, name, database] of known) {
    if (!database) continue
    const paths: string[] = []
    // SQLite keeps recent writes in the files beside the database.
    for (const path of [database, `${database}-wal`, `${database}-shm`]) {
      try {
        if ((await stat(path)).isFile()) paths.push(path)
      } catch {
        // Not there.
      }
    }
    if (paths[0] === database) sessions.push({ kind, name, paths, keep: true })
  }
  return sessions
}
