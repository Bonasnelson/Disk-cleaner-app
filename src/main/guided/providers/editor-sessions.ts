import { open, readdir, stat } from 'fs/promises'
import { join } from 'path'

export interface Session {
  kind:
    | 'ai-claude'
    | 'ai-codex'
    | 'ai-copilot'
    | 'ai-temp'
  /** The first path names the row; the rest go with it. */
  paths: string[]
  name: string
  project?: string
}

const CHUNK = 64 * 1024
const NAME_LENGTH = 60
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
