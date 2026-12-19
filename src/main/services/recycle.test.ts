import { readFile, readdir } from 'fs/promises'
import { join, relative } from 'path'
import { describe, expect, it } from 'vitest'

const MAIN = join(__dirname, '..')

describe('moving files to the Recycle Bin', () => {
  // A direct call would delete an oversized file for good. Merging upstream could bring one back.
  it('goes through the size check everywhere in the main process', async () => {
    const direct: string[] = []
    for (const name of await readdir(MAIN, { recursive: true })) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
      if ((await readFile(join(MAIN, name), 'utf8')).includes('.trashItem('))
        direct.push(relative(MAIN, join(MAIN, name)).replace(/\\/g, '/'))
    }
    expect(direct).toEqual(['services/recycle.ts'])
  })
})
