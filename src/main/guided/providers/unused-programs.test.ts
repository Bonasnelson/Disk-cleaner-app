import { utimes } from 'fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LINK_FORMS, makeJunction } from '../../services/made-up-links'
import { disk } from '../disk'
import { madeUpTree, type MadeUpTree } from './made-up-tree'
import { unusedPrograms } from './unused-programs'

vi.mock('../disk', async () => {
  const real = await import('fs/promises')
  return { disk: { ...real, readdir: vi.fn(real.readdir) } }
})

// Junctions are made by starting other programs, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 })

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
    displayIcon: '',
    ...over
  })

  /** A program folder whose files and own date are this many days before NOW. */
  async function folder(name: string, daysOld: number): Promise<string> {
    const changed = new Date(NOW - daysOld * DAY)
    await tree.file(`${name}/app.exe`, 10, changed)
    await utimes(tree.at(name), changed, changed)
    return tree.at(name)
  }

  const made = () => ({
    SystemDrive: tree.root.slice(0, 2),
    SystemRoot: tree.at('Windows'),
    ProgramData: tree.at('ProgramData'),
    ProgramFiles: tree.at('pf'),
    'ProgramFiles(x86)': tree.at('pf86'),
    USERPROFILE: tree.at('me'),
    APPDATA: tree.at('me/AppData/Roaming'),
    LOCALAPPDATA: tree.at('me/AppData/Local'),
    TEMP: tree.at('me/AppData/Local/Temp')
  })

  const scan = (programs: ReturnType<typeof program>[], env = made(), now = NOW) =>
    unusedPrograms({ programs, env, drive: tree.root[0], now })

  /** Far enough ahead that everything just made counts as long unchanged. */
  const later = () => Date.now() + 400 * DAY

  it('lists a large old program for information, with the size of its folder', async () => {
    const changed = new Date(NOW - 400 * DAY)
    await tree.large('studio/assets/big.pak', 1.5 * GIB, changed)
    await tree.file('studio/app.exe', 100, changed)
    for (const path of ['studio/assets', 'studio']) await utimes(tree.at(path), changed, changed)

    const items = await scan([
      program('Studio', { installLocation: tree.at('studio'), estimatedSize: 5 * GIB })
    ])

    expect(items).toEqual([
      expect.objectContaining({
        id: 'program:Studio',
        path: tree.at('studio'),
        name: 'Studio',
        category: 'programs',
        kind: 'unused-program',
        risk: 'keep',
        size: 1610612836,
        complete: true
      })
    ])
    expect(items[0].sizeEstimated).toBeUndefined()
  })

  it('measures a folder Windows has no size for', async () => {
    await tree.large('studio/big.pak', 1.5 * GIB)

    const items = await scan(
      [program('Studio', { installLocation: tree.at('studio'), estimatedSize: 0 })],
      made(),
      later()
    )

    expect(items.map((item) => item.size)).toEqual([1610612736])
  })

  it.each(['"$",0', '$,-101', '$'])(
    'measures the folder of the program icon, written as %s',
    async (form) => {
      await tree.large('tool/big.pak', 1.5 * GIB)
      const icon = await tree.file('tool/tool.exe', 0)

      const items = await scan(
        [program('Tool', { displayIcon: form.replace('$', () => icon) })],
        made(),
        later()
      )

      expect(items).toEqual([expect.objectContaining({ path: tree.at('tool'), size: 1610612736 })])
    }
  )

  it('leaves out a program whose folder turns out to be small', async () => {
    await tree.file('tiny/app.exe', 100)

    const items = await scan(
      [program('Tiny', { installLocation: tree.at('tiny') })],
      made(),
      later()
    )

    expect(items).toEqual([])
  })

  it.each([
    'pf',
    'pf86',
    'pf/Common Files',
    'pf/Common Files/Vendor',
    'Windows',
    'Windows/Installer/{id}',
    'ProgramData',
    'ProgramData/Package Cache/{id}',
    'me',
    'me/AppData',
    'me/AppData/Roaming',
    'me/AppData/Local',
    'me/AppData/LocalLow',
    'me/AppData/Local/Temp',
    'me/Downloads',
    'me/Desktop',
    'me/Documents'
  ])('keeps the Windows figure for a program said to be in %s', async (shared) => {
    const icon = await tree.file(`${shared}/app.exe`, 100)

    const items = await scan([program('Studio', { displayIcon: icon })], made(), later())

    expect(items).toEqual([expect.objectContaining({ size: 2 * GIB, sizeEstimated: true })])
  })

  it('keeps the Windows figure for a program said to take a whole drive', async () => {
    const drive = `${tree.root.slice(0, 2)}\\`

    const items = await scan([program('Studio', { installLocation: drive })], made(), later())

    expect(items).toEqual([expect.objectContaining({ size: 2 * GIB, sizeEstimated: true })])
  })

  it('keeps the Windows figure where a folder is shared or holds another program', async () => {
    await tree.file('suite/app.exe', 100)
    await tree.file('suite/addon/addon.exe', 100)
    await tree.file('pair/pair.exe', 100)

    const items = await scan(
      [
        program('Suite', { installLocation: tree.at('suite') }),
        program('Addon', { installLocation: tree.at('suite/addon'), estimatedSize: GIB }),
        program('One', { installLocation: tree.at('pair') }),
        program('Two', { displayIcon: tree.at('pair/pair.exe') })
      ],
      made(),
      later()
    )

    // The add-on has a folder of its own, which measures far below the limit.
    expect(items.map((item) => [item.name, item.size, item.sizeEstimated])).toEqual([
      ['Suite', 2 * GIB, true],
      ['One', 2 * GIB, true],
      ['Two', 2 * GIB, true]
    ])
  })

  it('keeps the Windows figure, and says so, without a folder to measure', async () => {
    const items = await scan([
      program('Unrecorded'),
      program('Gone', { installLocation: tree.at('gone') }),
      program('Relative', { displayIcon: 'app.exe,0' })
    ])

    expect(items.map((item) => [item.name, item.size, item.sizeEstimated])).toEqual([
      ['Unrecorded', 2 * GIB, true],
      ['Gone', 2 * GIB, true],
      ['Relative', 2 * GIB, true]
    ])
  })

  it.each(LINK_FORMS)('does not measure through a %s junction', async (link) => {
    await tree.large('elsewhere/big.pak', 1.5 * GIB)
    await makeJunction(tree.at('elsewhere'), tree.at('linked'), link)

    const items = await scan(
      [program('Linked', { installLocation: tree.at('linked') })],
      made(),
      later()
    )

    expect(items).toEqual([expect.objectContaining({ size: 2 * GIB, sizeEstimated: true })])
  })

  it('does not report less than Windows does from a folder it cannot fully read', async () => {
    await tree.file('locked/sub/app.exe', 100)
    const read = vi.mocked(disk.readdir).getMockImplementation() as (...a: unknown[]) => never
    vi.mocked(disk.readdir).mockImplementation(((path: string, how: unknown) =>
      path === tree.at('locked/sub')
        ? Promise.reject(Object.assign(new Error('denied'), { code: 'EPERM' }))
        : read(path, how)) as typeof disk.readdir)

    const items = await scan(
      [program('Locked', { installLocation: tree.at('locked') })],
      made(),
      later()
    )

    vi.mocked(disk.readdir).mockImplementation(read as typeof disk.readdir)
    expect(items).toEqual([expect.objectContaining({ size: 2 * GIB, sizeEstimated: true })])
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
    expect(await scan([program('Somewhere')], { ...made(), SystemDrive: other })).toEqual([])
  })
})
