import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { spawn, type ChildProcess } from 'child_process'
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'

const denied = vi.hoisted(() => ({ folder: '' }))
vi.mock('fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('fs/promises')>()
  return {
    ...real,
    readdir: (folder: string, options: never) =>
      folder === denied.folder
        ? Promise.reject(Object.assign(new Error('denied'), { code: 'EPERM' }))
        : real.readdir(folder, options)
  }
})

import { queryFileBlockers } from '../services/cleaner-blockers'
import { LINK_FORMS, makeJunction, removeMadeUp } from '../services/made-up-links'
import { checkItem, type SystemFacts } from './checks'

// Making a junction starts Windows tools, which can be slow when the whole suite runs.
vi.setConfig({ testTimeout: 30_000 })

// Every test works on made-up files in its own temporary folder.
describe.skipIf(process.platform !== 'win32')('pre-delete checks', () => {
  let root: string
  let folder: string

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'guided-checks-')))
    folder = path.join(root, 'cache')
    await mkdir(path.join(folder, 'deep'), { recursive: true })
    await writeFile(path.join(folder, 'one.bin'), 'x'.repeat(100))
    await writeFile(path.join(folder, 'deep', 'two.bin'), 'x'.repeat(50))
  })

  afterEach(async () => {
    denied.folder = ''
    removeMadeUp(root)
  })

  const facts = (over: Partial<SystemFacts> = {}): SystemFacts => ({
    protectedFolders: {
      windows: 'C:\\Windows',
      programData: 'C:\\ProgramData',
      roots: [],
      userContent: [path.join(root, 'Documents')]
    },
    running: [],
    references: [],
    exclusions: [],
    findLocks: async () => [],
    ...over
  })

  const failed = async (
    over: Partial<SystemFacts> = {},
    item: { path: string; rebuildableCache?: boolean } = { path: folder }
  ): Promise<string[]> => (await checkItem(item, facts(over))).failures.map((f) => f.check)

  const add = async (name: string, content = 'x'): Promise<void> => {
    await mkdir(path.dirname(path.join(folder, name)), { recursive: true })
    await writeFile(path.join(folder, name), content)
  }

  it('passes an ordinary cache and reports its size', async () => {
    const report = await checkItem({ path: folder }, facts())
    expect(report.failures).toEqual([])
    expect(report.holds).toEqual([])
    expect(report.size).toBe(150)
    expect(report.complete).toBe(true)
    expect(report.lastChanged).toBeGreaterThan(0)
  })

  it('refuses a folder with a junction inside and leaves the target alone', async () => {
    const target = path.join(root, 'Documents')
    await mkdir(target)
    await writeFile(path.join(target, 'keep.txt'), 'keep')
    await symlink(target, path.join(folder, 'deep', 'alias'), 'junction')
    const report = await checkItem({ path: folder }, facts())
    expect(report.failures.map((f) => f.check)).toEqual(['link'])
    expect(report.size).toBe(150)
    expect(await readdir(target)).toEqual(['keep.txt'])
  })

  it('refuses an item that is a junction or is reached through one', async () => {
    const alias = path.join(root, 'alias')
    await symlink(folder, alias, 'junction')
    expect(await failed({}, { path: alias })).toEqual(['link'])
    expect(await failed({}, { path: path.join(alias, 'deep') })).toEqual(['link'])
  })

  it.each(LINK_FORMS)('sees a %s junction inside, as and above the item', async (form) => {
    const target = path.join(root, 'Documents')
    await mkdir(path.join(target, 'sub'), { recursive: true })
    await writeFile(path.join(target, 'sub', 'keep.txt'), 'keep')

    makeJunction(target, path.join(folder, 'deep', 'alias'), form)
    const inside = await checkItem({ path: folder }, facts())
    expect(inside.failures.map((f) => f.check)).toEqual(['link'])
    expect(inside.size).toBe(150)

    const alias = path.join(root, 'alias')
    makeJunction(folder, alias, form)
    expect(await failed({}, { path: alias })).toEqual(['link'])
    expect(await failed({}, { path: path.join(alias, 'deep') })).toEqual(['link'])
    expect(await readdir(path.join(target, 'sub'))).toEqual(['keep.txt'])
  })

  it('refuses a protected folder', async () => {
    const documents = path.join(root, 'Documents')
    await mkdir(documents)
    expect(await failed({}, { path: documents })).toEqual(['protected'])
  })

  it('refuses a folder that a running program comes from', async () => {
    const report = await checkItem(
      { path: folder },
      facts({ running: [{ source: 'tool.exe', text: path.join(folder, 'deep', 'tool.exe') }] })
    )
    expect(report.failures).toEqual([{ check: 'in-use', detail: 'tool.exe' }])
  })

  it('refuses a folder that a variable, shortcut or setting points into', async () => {
    const json = `{"java.home": "${folder.replaceAll('\\', '\\\\')}\\\\deep"}`
    for (const text of [
      `C:\\tools;${folder}\\deep;C:\\more`,
      `"${folder.toUpperCase()}" --start`,
      folder.replaceAll('\\', '/'),
      json
    ])
      expect(await failed({ references: [{ source: 'PATH', text }] }), text).toEqual(['referenced'])
  })

  it('ignores references to the parent folder or a similarly named one', async () => {
    const references = [
      { source: 'TEMP', text: root },
      { source: 'PATH', text: `${folder}2\\bin` }
    ]
    expect(await failed({ references })).toEqual([])
  })

  it('refuses unsaved and auto-recovery work', async () => {
    for (const name of ['~$report.docx', 'draft.asd', 'AutoRecover\\a.tmp', 'Backups\\untitled']) {
      await add(name)
      expect(await failed(), name).toContain('unsaved-work')
      await rm(path.join(folder, name.split('\\')[0]), { recursive: true })
    }
  })

  it('refuses database data unless the folder is a rebuildable cache', async () => {
    await add('deep\\index.sqlite')
    expect(await failed()).toEqual(['database'])
    expect(await failed({}, { path: folder, rebuildableCache: true })).toEqual([])
  })

  it('refuses documents and camera photos', async () => {
    for (const name of ['thesis.docx', 'IMG_1.CR2']) {
      await add(name)
      expect(await failed(), name).toEqual(['documents'])
      await rm(path.join(folder, name))
    }
  })

  it('allows a folder with saved passwords only as a separate, named decision', async () => {
    await add('profile\\Login Data', 'fake')
    await add('profile\\Bookmarks', 'fake')
    await add('keys\\id_ed25519', 'fake')
    await add('vault.kdbx', 'fake')
    const report = await checkItem({ path: folder }, facts())
    expect(report.failures).toEqual([])
    expect(report.holds).toEqual(['bookmarks', 'keys', 'saved passwords'])
  })

  it('refuses a folder holding something the user excluded', async () => {
    expect(await failed({ exclusions: [path.join(folder, 'deep')] })).toEqual(['excluded'])
    expect(await failed({ exclusions: ['*.bin'] })).toEqual(['excluded'])
    expect(await failed({ exclusions: [root] })).toEqual(['excluded'])
  })

  it('marks the size partial and refuses when part cannot be read', async () => {
    denied.folder = path.join(folder, 'deep')
    const report = await checkItem({ path: folder }, facts())
    expect(report.failures.map((f) => f.check)).toEqual(['unreadable'])
    expect(report.complete).toBe(false)
    expect(report.size).toBe(100)
  })

  it('passes a folder that Windows says nothing is holding', async () => {
    const report = await checkItem({ path: folder }, facts({ findLocks: queryFileBlockers }))
    expect(report.failures).toEqual([])
  }, 30_000)

  it('is not put off by a path too long for Windows to look up', async () => {
    await add(path.join('a'.repeat(100), 'b'.repeat(100), 'c'.repeat(60), 'deep.bin'))
    const report = await checkItem({ path: folder }, facts({ findLocks: queryFileBlockers }))
    expect(report.failures).toEqual([])
  }, 30_000)

  it('refuses everything it could not check', async () => {
    expect(await failed({ running: null })).toEqual(['not-checked'])
    expect(await failed({ references: null })).toEqual(['not-checked'])
    expect(await failed({ findLocks: async () => Promise.reject(new Error('timed out')) })).toEqual(
      ['not-checked']
    )
    expect(await failed({}, { path: path.join(root, 'gone') })).toEqual(['not-checked'])
  })

  describe('with a file held open by another program', () => {
    let holder: ChildProcess

    beforeEach(async () => {
      const held = path.join(folder, 'one.bin')
      holder = spawn('powershell.exe', [
        '-NoProfile',
        '-Command',
        `$f=[IO.File]::Open('${held}','Open','Read','None'); 'ready'; Start-Sleep 60`
      ])
      await new Promise((ready, fail) => {
        holder.stdout!.once('data', ready)
        holder.once('error', fail)
      })
    }, 30_000)

    afterEach(async () => {
      const gone = new Promise((done) => holder.once('exit', done))
      holder.kill()
      await gone
    })

    it('names the program to close', async () => {
      const report = await checkItem({ path: folder }, facts({ findLocks: queryFileBlockers }))
      expect(report.failures).toHaveLength(1)
      expect(report.failures[0].check).toBe('locked')
      expect(report.failures[0].detail).toMatch(/powershell/i)
    }, 30_000)
  })
})
