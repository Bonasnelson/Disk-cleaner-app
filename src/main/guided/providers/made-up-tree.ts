import { mkdir, mkdtemp, realpath, utimes, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { removeMadeUp } from '../../services/made-up-links'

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
    remove: async () => removeMadeUp(root)
  }
}

export type MadeUpTree = Awaited<ReturnType<typeof madeUpTree>>
