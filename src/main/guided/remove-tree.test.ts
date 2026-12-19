import { spawn, type ChildProcess } from 'child_process'
import { access, mkdir, readdir, symlink } from 'fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { disk } from './disk'
import { madeUpTree, type MadeUpTree } from './providers/made-up-tree'
import { removeTree } from './remove-tree'
import { LINK_FORMS, makeJunction } from '../services/made-up-links'

// Making a junction starts Windows tools, which can be slow when the whole suite runs.
vi.setConfig({ testTimeout: 30_000 })

// The real file system, with calls that one test at a time can interrupt.
vi.mock('./disk', async () => {
  const real = await import('fs/promises')
  const spied = { rename: real.rename, unlink: real.unlink, open: real.open, readdir: real.readdir }
  return {
    disk: {
      ...real,
      ...Object.fromEntries(Object.entries(spied).map(([name, call]) => [name, vi.fn(call)]))
    }
  }
})

describe.skipIf(process.platform !== 'win32')('removing a checked item', () => {
  let tree: MadeUpTree
  let holder: ChildProcess | undefined

  beforeEach(async () => {
    tree = await madeUpTree('guided-remove-')
  })

  afterEach(async () => {
    if (holder) {
      const gone = new Promise((resolve) => holder?.once('exit', resolve))
      holder.kill()
      await gone
      holder = undefined
    }
    await tree.remove()
  })

  const exists = (path: string): Promise<boolean> =>
    access(path).then(
      () => true,
      () => false
    )

  /** Another program that keeps the file open for itself until it is stopped. */
  const holdOpen = async (file: string): Promise<void> => {
    const script = `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'None'); 'held'; Start-Sleep 60`
    holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
    await new Promise<void>((resolve, reject) => {
      holder?.stdout?.on('data', (data) => String(data).includes('held') && resolve())
      holder?.on('exit', () => reject(new Error('the holder stopped early')))
    })
  }

  it('removes a folder and everything in it, counting the bytes', async () => {
    await tree.file('cache/one.bin', 100)
    await tree.file('cache/deep/er/two.bin', 50)
    await tree.file('cache/app.asar', 8)

    const removal = await removeTree(tree.at('cache'))

    expect(removal).toEqual({ removedBytes: 158, locked: false, left: [] })
    expect(await exists(tree.at('cache'))).toBe(false)
  })

  it('removes a single file', async () => {
    await tree.file('setup.exe', 30)

    expect(await removeTree(tree.at('setup.exe'))).toEqual({
      removedBytes: 30,
      locked: false,
      left: []
    })
    expect(await exists(tree.at('setup.exe'))).toBe(false)
  })

  it('leaves a junction and what it points to alone', async () => {
    await tree.file('outside/keep.txt', 4)
    await tree.file('cache/one.bin', 10)
    await symlink(tree.at('outside'), tree.at('cache/alias'), 'junction')

    const removal = await removeTree(tree.at('cache'))

    expect(removal.removedBytes).toBe(10)
    expect(removal.left).toEqual([tree.at('cache/alias'), tree.at('cache')])
    expect(await readdir(tree.at('outside'))).toEqual(['keep.txt'])
  })

  it.each(LINK_FORMS)('leaves a %s junction inside and its target alone', async (form) => {
    await tree.file('outside/keep.txt', 4)
    await tree.file('cache/one.bin', 10)
    makeJunction(tree.at('outside'), tree.at('cache/alias'), form)

    const removal = await removeTree(tree.at('cache'))

    expect(removal.removedBytes).toBe(10)
    expect(removal.left).toEqual([tree.at('cache/alias'), tree.at('cache')])
    expect(await readdir(tree.at('outside'))).toEqual(['keep.txt'])
  })

  it.each(LINK_FORMS)('removes nothing through an item that is a %s junction', async (form) => {
    await tree.file('outside/keep.txt', 4)
    makeJunction(tree.at('outside'), tree.at('alias'), form)

    const removal = await removeTree(tree.at('alias'))

    expect(removal).toEqual({ removedBytes: 0, locked: false, left: [tree.at('alias')] })
    expect(await readdir(tree.at('outside'))).toEqual(['keep.txt'])
  })

  it('removes nothing from a folder another program holds a file in', async () => {
    await tree.file('cache/aaa.bin', 10)
    await tree.file('cache/held.bin', 20)
    await holdOpen(tree.at('cache/held.bin'))

    const removal = await removeTree(tree.at('cache'))

    expect(removal).toEqual({ removedBytes: 0, locked: true, left: [tree.at('cache')] })
    expect((await readdir(tree.at('cache'))).sort()).toEqual(['aaa.bin', 'held.bin'])
    expect(await readdir(tree.root)).toEqual(['cache'])
  }, 30_000)

  it('reports a held single file as locked', async () => {
    await mkdir(tree.at('d'))
    await tree.file('d/held.bin', 20)
    await holdOpen(tree.at('d/held.bin'))

    expect(await removeTree(tree.at('d/held.bin'))).toEqual({
      removedBytes: 0,
      locked: true,
      left: [tree.at('d/held.bin')]
    })
  }, 30_000)

  /** Lets the folder be renamed away, then refuses to let it be renamed back. */
  const refuseRenameBack = async (times: number): Promise<void> => {
    const { rename } = await import('fs/promises')
    const refuse = async (): Promise<never> => {
      throw Object.assign(new Error('held'), { code: 'EPERM' })
    }
    vi.mocked(disk.rename).mockImplementationOnce(rename)
    for (let n = 0; n < times; n++) vi.mocked(disk.rename).mockImplementationOnce(refuse)
  }

  it('carries on when the folder is briefly held while being renamed back', async () => {
    await tree.file('cache/one.bin', 10)
    await refuseRenameBack(2)

    const removal = await removeTree(tree.at('cache'))

    expect(removal).toEqual({ removedBytes: 10, locked: false, left: [] })
    expect(await readdir(tree.root)).toEqual([])
  })

  it('says where the folder is when it cannot be renamed back', async () => {
    await tree.file('cache/one.bin', 10)
    await refuseRenameBack(100)

    const removal = await removeTree(tree.at('cache'))
    vi.mocked(disk.rename).mockReset()

    const moved = `${tree.at('cache')}.tidy-probe`
    expect(removal).toEqual({ removedBytes: 0, locked: false, left: [moved], movedTo: moved })
    expect(await readdir(moved)).toEqual(['one.bin'])
  }, 30_000)

  it.each(LINK_FORMS)(
    'cannot be led away by swapping a folder for a %s junction mid-delete',
    async (form) => {
      const real = await import('fs/promises')
      for (const name of ['outside/a.bin', 'outside/b.bin']) await tree.file(name, 4)
      for (const name of ['cache/sub/a.bin', 'cache/sub/b.bin']) await tree.file(name, 10)
      let swapped = false
      vi.mocked(disk.unlink).mockImplementationOnce(async (path) => {
        // What a hostile program would try: move the files aside, then the folder.
        for (const name of ['a.bin', 'b.bin'])
          await real.rename(tree.at(`cache/sub/${name}`), tree.at(name)).catch(() => {})
        try {
          await real.rename(tree.at('cache/sub'), tree.at('moved'))
          makeJunction(tree.at('outside'), tree.at('cache/sub'), form)
          swapped = true
        } catch {
          // Windows refused.
        }
        await real.unlink(path).catch(() => {})
      })

      await removeTree(tree.at('cache'))

      expect((await readdir(tree.at('outside'))).sort()).toEqual(['a.bin', 'b.bin'])
      expect(swapped).toBe(false)
    }
  )

  it.each(LINK_FORMS)(
    'deletes nothing in a folder swapped for a %s junction before its files were held',
    async (form) => {
      const real = await import('fs/promises')
      await tree.file('outside/keep.bin', 4)
      await tree.file('cache/sub/one.bin', 10)
      const list = vi.mocked(disk.readdir).getMockImplementation()!
      vi.mocked(disk.readdir).mockImplementation((async (path: string, options: never) => {
        if (path === tree.at('cache/sub')) {
          vi.mocked(disk.readdir).mockImplementation(list)
          await real.rename(path, tree.at('moved'))
          makeJunction(tree.at('outside'), path, form)
        }
        return real.readdir(path, options)
      }) as typeof disk.readdir)

      const removal = await removeTree(tree.at('cache'))

      expect(await readdir(tree.at('outside'))).toEqual(['keep.bin'])
      expect(removal.removedBytes).toBe(0)
      expect(removal.left).toContain(tree.at('cache/sub'))
    }
  )

  /** As Windows answers for a file another program holds. */
  const busy = async (): Promise<never> => {
    throw Object.assign(new Error('busy'), { code: 'EBUSY' })
  }

  it('still deletes the other files when the first one cannot be opened', async () => {
    const real = await import('fs/promises')
    await tree.file('cache/a.bin', 10)
    await tree.file('cache/b.bin', 20)
    vi.mocked(disk.open).mockImplementation((path, flags) =>
      String(path).endsWith('a.bin') ? busy() : real.open(path, flags)
    )
    vi.mocked(disk.unlink).mockImplementation((path) =>
      String(path).endsWith('a.bin') ? busy() : real.unlink(path)
    )

    const removal = await removeTree(tree.at('cache'))
    vi.mocked(disk.open).mockReset()
    vi.mocked(disk.unlink).mockReset()

    expect(removal).toEqual({
      removedBytes: 20,
      locked: true,
      left: [tree.at('cache/a.bin'), tree.at('cache')]
    })
  })

  it('deletes no file from a folder where none can be held', async () => {
    await tree.file('cache/a.bin', 10)
    vi.mocked(disk.open).mockImplementation(busy)

    const removal = await removeTree(tree.at('cache'))
    vi.mocked(disk.open).mockReset()

    expect(await readdir(tree.at('cache'))).toEqual(['a.bin'])
    expect(removal).toEqual({
      removedBytes: 0,
      locked: true,
      left: [tree.at('cache/a.bin'), tree.at('cache')]
    })
  })

  it('has nothing to do for a path that is already gone', async () => {
    expect(await removeTree(tree.at('gone'))).toEqual({ removedBytes: 0, locked: false, left: [] })
  })
})
