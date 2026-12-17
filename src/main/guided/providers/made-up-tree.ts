import { mkdir, mkdtemp, realpath, rm, utimes, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'

/** A made-up folder tree for tests, in its own temporary folder. */
export async function madeUpTree(prefix: string) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), prefix)))
  const at = (relative: string): string => path.join(root, relative)
  return {
    root,
    at,
    async file(relative: string, content: string | number = 10, changed?: Date): Promise<string> {
      const full = at(relative)
      await mkdir(path.dirname(full), { recursive: true })
      await writeFile(full, typeof content === 'number' ? Buffer.alloc(content) : content)
      if (changed) await utimes(full, changed, changed)
      return full
    },
    remove: () => rm(root, { recursive: true, force: true })
  }
}

export type MadeUpTree = Awaited<ReturnType<typeof madeUpTree>>
