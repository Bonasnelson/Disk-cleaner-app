import { symlink } from 'fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { madeUpTree, type MadeUpTree } from './made-up-tree'
import { removedProgramFolders, type RemovedProgramOptions } from './removed-programs'

const DAY = 24 * 60 * 60 * 1000

describe.skipIf(process.platform !== 'win32')('folders left by removed programs', () => {
  let tree: MadeUpTree
  let options: RemovedProgramOptions

  beforeEach(async () => {
    tree = await madeUpTree('guided-removed-')
    options = {
      env: {
        LOCALAPPDATA: tree.at('Local'),
        APPDATA: tree.at('Roaming'),
        ProgramData: tree.at('ProgramData'),
        ProgramFiles: tree.at('pf'),
        'ProgramFiles(x86)': tree.at('pf86')
      },
      drive: tree.root[0],
      inventory: { programs: [], storeApps: [], pythons: [] },
      running: [],
      listed: [],
      ownFolders: [],
      // Forty days from now, so the files just written count as long untouched.
      now: Date.now() + 40 * DAY
    }
  })

  afterEach(async () => {
    await tree.remove()
  })

  const rows = async (over: Partial<RemovedProgramOptions> = {}): Promise<string[]> => {
    const items = await removedProgramFolders({ ...options, ...over })
    return items
      .map((item) => `${item.name} ${item.risk} ${item.size}${item.needsAdmin ? ' admin' : ''}`)
      .sort()
  }

  const program = (displayName: string, installLocation = '') => ({
    displayName,
    publisher: '',
    installLocation
  })

  it('lists folders that no installed program or Store app accounts for, to be checked', async () => {
    await tree.file('Local/OldGame/data.bin', 11)
    await tree.file('Roaming/GoneEditor/settings.ini', 12)
    await tree.file('ProgramData/GoneService/a.bin', 13)
    await tree.file('pf/Portable Tool/tool.exe', 14)
    await tree.file('Local/Paint Shed/a.bin', 15)
    await tree.file('Roaming/WeatherBox/a.bin', 16)
    await tree.file('Local/Microsoft/a.bin', 17)
    await tree.file('Local/Nothing/empty', 0)

    const found = await rows({
      inventory: {
        programs: [program('Paint Shed 4.2')],
        storeApps: [{ name: 'Contoso.WeatherBox', installLocation: '' }],
        pythons: []
      }
    })

    expect(found).toEqual([
      'GoneEditor check 12',
      'GoneService check 13 admin',
      'OldGame check 11',
      'Portable Tool check 14 admin'
    ])
  })

  it('never lists folders that Windows or software licensing owns', async () => {
    await tree.file('Local/VirtualStore/a.bin', 10)
    await tree.file('Local/ElevatedDiagnostics/a.bin', 10)
    await tree.file('Local/PlaceholderTileLogoFolder/a.bin', 10)
    await tree.file('ProgramData/Whesvc/a.bin', 10)
    await tree.file('ProgramData/FLEXnet/a.bin', 10)
    await tree.file('ProgramData/regid.1986-12.com.adobe/a.bin', 10)

    expect(await rows()).toEqual([])
  })

  it('keeps the folder above and data belonging to something installed', async () => {
    await tree.file('pf/Acme/Rocket/rocket.exe', 10)
    await tree.file('pf/Handy/handy.exe', 10)
    await tree.file('Local/Handy/settings.ini', 10)

    const found = await rows({
      inventory: {
        programs: [program('Rocket', tree.at('pf/Acme/Rocket'))],
        storeApps: [],
        pythons: []
      }
    })

    // Handy has no uninstall entry, so only its Program Files folder is offered for checking.
    expect(found).toEqual(['Handy check 10 admin'])
  })

  it('leaves out what is running, recently changed, already listed or our own', async () => {
    await tree.file('Local/Busy/busy.exe', 10)
    await tree.file('Local/Fresh/a.bin', 10, new Date(Date.now() + 20 * DAY))
    await tree.file('Local/Holder/cache/a.bin', 10)
    await tree.file('Roaming/Tidy Drive/config.json', 10)

    const found = await rows({
      running: [{ source: 'busy', text: tree.at('Local/Busy/busy.exe') }],
      listed: [{ path: tree.at('Local/Holder/cache') }],
      ownFolders: [tree.at('Roaming/Tidy Drive')]
    })

    expect(found).toEqual([])
  })

  it('never lists a link', async () => {
    await tree.file('real/a.bin', 10)
    await tree.file('Local/keep.txt', 1)
    await symlink(tree.at('real'), tree.at('Local/Linked'), 'junction')

    expect(await rows()).toEqual([])
  })

  it('leaves out other drives', async () => {
    await tree.file('Local/OldGame/data.bin', 11)

    expect(await rows({ drive: tree.root[0].toUpperCase() === 'Q' ? 'R' : 'Q' })).toEqual([])
  })
})
