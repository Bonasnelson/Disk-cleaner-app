import { pathToFileURL } from 'url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { madeUpTree, type MadeUpTree } from './made-up-tree'
import { editorProjects, installedRuntimes, type RuntimeOptions } from './runtimes'

describe.skipIf(process.platform !== 'win32')('installed runtimes', () => {
  let tree: MadeUpTree
  let options: RuntimeOptions

  beforeEach(async () => {
    tree = await madeUpTree('guided-runtimes-')
    options = {
      env: {
        ProgramFiles: tree.at('pf'),
        USERPROFILE: tree.at('me'),
        APPDATA: tree.at('Roaming'),
        LOCALAPPDATA: tree.at('Local'),
        NVM_HOME: tree.at('nvm')
      },
      drive: tree.root[0],
      pythons: [],
      programs: [],
      projects: []
    }
  })

  afterEach(async () => {
    await tree.remove()
  })

  async function everyRuntime(): Promise<void> {
    await tree.file('Python312/python.exe', 20)
    options.pythons = [{ version: '3.12', path: tree.at('Python312') + '\\' }]
    await tree.file('pf/Eclipse Adoptium/jdk-17/release', 'JAVA_VERSION="17.0.2"\n')
    await tree.file('me/.jdks/temurin-21/release', 'JAVA_VERSION="21"\n')
    await tree.file('pf/nodejs/node.exe', 30)
    options.programs = [{ displayName: 'Node.js', displayVersion: '22.3.0', installLocation: '' }]
    await tree.file('nvm/v18.20.1/node.exe', 40)
  }

  it('lists each version with its size and install date, for information only', async () => {
    await everyRuntime()

    const items = await installedRuntimes(options)

    expect(items.map((item) => item.name).sort()).toEqual([
      'Java 17.0.2',
      'Java 21',
      'Node.js 18.20.1',
      'Node.js 22.3.0',
      'Python 3.12'
    ])
    expect(new Set(items.map((item) => `${item.category} ${item.risk}`))).toEqual(
      new Set(['runtimes keep'])
    )
    const python = items.find((item) => item.kind === 'runtime-python')
    expect(python).toMatchObject({ path: tree.at('Python312'), size: 20 })
    expect(python?.installed).toBeGreaterThan(0)
  })

  it('says which projects name each version', async () => {
    await everyRuntime()
    await tree.file('code/api/.venv/pyvenv.cfg', `home = ${tree.at('Python312')}\nversion = 3.12.1\n`)
    await tree.file('code/tool/.python-version', '3.12\n')
    await tree.file('code/web/.nvmrc', 'v18\n')
    await tree.file('code/site/.node-version', '22.3.0\n')
    await tree.file('code/app/.java-version', '21\n')
    await tree.file('code/old/.nvmrc', '1\n')
    await tree.file('code/lts/.nvmrc', 'lts/iron\n')
    options.projects = ['api', 'tool', 'web', 'site', 'app', 'old', 'lts', 'gone'].map((name) =>
      tree.at(`code/${name}`)
    )

    const items = await installedRuntimes(options)

    const usedBy = Object.fromEntries(
      items.map((item) => [item.name, (item.usedBy ?? []).map((folder) => folder.split('\\').pop())])
    )
    expect(usedBy).toEqual({
      'Java 17.0.2': [],
      'Java 21': ['app'],
      'Node.js 18.20.1': ['web'],
      'Node.js 22.3.0': ['site'],
      'Python 3.12': ['api', 'tool']
    })
  })

  it('leaves out other drives', async () => {
    await everyRuntime()
    options.drive = tree.root[0].toUpperCase() === 'Q' ? 'R' : 'Q'

    expect(await installedRuntimes(options)).toEqual([])
  })

  it('takes project folders from the editors, local ones only', async () => {
    const workspace = (folder: string) => JSON.stringify({ folder })
    await tree.file(
      'Roaming/Code/User/workspaceStorage/a/workspace.json',
      workspace(pathToFileURL(tree.at('code/shop')).href)
    )
    await tree.file(
      'Roaming/Cursor/User/workspaceStorage/b/workspace.json',
      workspace('vscode-remote://ssh-remote+box/home/me/site')
    )
    await tree.file('Roaming/Code/User/workspaceStorage/c/workspace.json', 'not json')

    expect(await editorProjects(options.env)).toEqual([tree.at('code/shop')])
  })
})
