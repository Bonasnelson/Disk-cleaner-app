import { utimes } from 'fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { madeUpTree, type MadeUpTree } from './made-up-tree'
import { unusedPrograms } from './unused-programs'

const DAY = 24 * 60 * 60 * 1000
const GIB = 1024 ** 3
const NOW = new Date('2026-12-17T12:00:00Z').getTime()

describe.skipIf(process.platform !== 'win32')('large programs not changed for a long time', () => {
  let tree: MadeUpTree

  beforeEach(async () => {
    tree = await madeUpTree('guided-unused-')
  })

  afterEach(async () => {
    await tree.remove()
  })

  const program = (displayName: string, over: Record<string, unknown> = {}) => ({
    id: displayName,
    displayName,
    estimatedSize: 2 * GIB,
    installDate: '20250101',
    installLocation: '',
    ...over
  })

  /** A program folder whose files and own date are this many days before NOW. */
  async function folder(name: string, daysOld: number): Promise<string> {
    const changed = new Date(NOW - daysOld * DAY)
    await tree.file(`${name}/app.exe`, 10, changed)
    await utimes(tree.at(name), changed, changed)
    return tree.at(name)
  }

  const scan = (programs: ReturnType<typeof program>[], systemDrive = tree.root.slice(0, 2)) =>
    unusedPrograms({ programs, drive: tree.root[0], systemDrive, now: NOW })

  it('lists a large old program for information, with the size Windows records', async () => {
    const studio = await folder('studio', 400)

    const items = await scan([program('Studio', { installLocation: studio })])

    expect(items).toEqual([
      expect.objectContaining({
        id: 'program:Studio',
        path: studio,
        name: 'Studio',
        category: 'programs',
        kind: 'unused-program',
        risk: 'keep',
        size: 2 * GIB
      })
    ])
  })

  it('leaves out small, recently changed and undated programs', async () => {
    const updated = await folder('updated', 20)

    const items = await scan([
      program('Small', { estimatedSize: GIB - 1 }),
      program('Updated', { installLocation: updated }),
      program('New', { installDate: '20261101' }),
      program('Undated', { installDate: '' })
    ])

    expect(items).toEqual([])
  })

  it('counts a program with no recorded folder as being on the system drive', async () => {
    const other = tree.root[0].toUpperCase() === 'Q' ? 'R:' : 'Q:'

    expect(await scan([program('Somewhere')])).toHaveLength(1)
    expect(await scan([program('Somewhere')], other)).toEqual([])
  })
})
