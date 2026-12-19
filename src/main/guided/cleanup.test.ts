import { access, readdir, symlink } from 'fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CleanupRequest, GuidedItem, ItemOutcome } from '../../shared/guided-types'
import type { SystemFacts } from './checks'
import { checkSelection, cleanUp, type CleanupDeps } from './cleanup'
import { madeUpTree, type MadeUpTree } from './providers/made-up-tree'
import { measureItem } from './providers/measure'

describe.skipIf(process.platform !== 'win32')('cleaning up what was picked', () => {
  let tree: MadeUpTree
  let facts: SystemFacts
  let bin: { count: number; size: number }
  let emptied: string[]
  let free: number

  beforeEach(async () => {
    tree = await madeUpTree('guided-cleanup-')
    facts = {
      protectedFolders: {
        windows: 'C:\\Windows',
        programData: 'C:\\ProgramData',
        roots: [],
        userContent: [tree.at('Documents')]
      },
      running: [],
      references: [],
      exclusions: [],
      findLocks: async () => []
    }
    bin = { count: 0, size: 0 }
    emptied = []
    free = 1000
  })

  afterEach(async () => {
    await tree.remove()
  })

  const exists = (relative: string): Promise<boolean> =>
    access(tree.at(relative)).then(
      () => true,
      () => false
    )

  /** A row as the scan would have listed it. */
  const row = async (relative: string, over: Partial<GuidedItem> = {}): Promise<GuidedItem> => {
    const item = await measureItem([tree.at(relative)], {
      name: relative,
      category: 'caches',
      kind: 'test-cache',
      risk: 'safe'
    })
    return { ...(item as GuidedItem), ...over }
  }

  const deps = (over: Partial<CleanupDeps> = {}): CleanupDeps => ({
    facts: async () => facts,
    recycleBin: {
      query: async () => bin,
      empty: async (drive) => {
        emptied.push(drive)
        bin = { count: 0, size: 0 }
        return { payloadsFailed: 0 }
      }
    },
    elevate: null,
    freeSpace: async () => free++,
    ...over
  })

  const run = (
    items: GuidedItem[],
    request: Partial<CleanupRequest> = {},
    over: Partial<CleanupDeps> = {}
  ) =>
    cleanUp(
      items,
      { ids: items.map((item) => item.id), confirmed: [], dryRun: false, ...request },
      deps(over)
    )

  const brief = (outcomes: ItemOutcome[]): string[] =>
    outcomes.map((o) =>
      [o.outcome, o.reason, o.removedBytes].filter((x) => x !== undefined).join(' ')
    )

  const broken = async (): Promise<never> => {
    throw new Error('not available')
  }

  /** A Recycle Bin row and two folders, with three bytes in the bin. */
  const withBin = async (): Promise<GuidedItem[]> => {
    bin = { count: 1, size: 3 }
    await tree.file('one/a.bin', 10)
    await tree.file('two/b.bin', 20)
    const recycled: GuidedItem = {
      ...(await row('one')),
      id: 'bin',
      name: 'C:',
      category: 'recycle-bin',
      path: 'C:\\$Recycle.Bin',
      risk: 'check',
      size: 3
    }
    return [recycled, await row('one'), await row('two')]
  }

  it('skips only the row whose check throws', async () => {
    const items = await withBin()
    let asked = 0
    const source = {
      source: 'a setting',
      get text(): string {
        if (asked++ === 0) throw new Error('unreadable setting')
        return ''
      }
    }
    facts.running = [source]

    const report = await run(items)

    expect(brief(report.outcomes)).toEqual(['removed 3', 'skipped not-checked 0', 'removed 20'])
    expect([await exists('one'), await exists('two')]).toEqual([true, false])
  })

  it('still empties the Recycle Bin when the facts for folders cannot be read', async () => {
    const report = await run(await withBin(), {}, { facts: broken })

    expect(brief(report.outcomes)).toEqual([
      'removed 3',
      'skipped not-checked 0',
      'skipped not-checked 0'
    ])
    expect([await exists('one'), await exists('two')]).toEqual([true, true])
  })

  it.each([
    ['cannot be read', { query: broken }, 'skipped not-checked 0'],
    ['cannot be emptied', { empty: broken }, 'failed could-not-delete 0']
  ])('cleans the other rows when the Recycle Bin %s', async (_what, over, expected) => {
    const items = await withBin()
    const recycleBin = { ...deps().recycleBin, ...over }

    const report = await run(items, {}, { recycleBin })

    expect(brief(report.outcomes)).toEqual([expected, 'removed 10', 'removed 20'])
  })

  it('takes the bin as emptied when it cannot be read afterwards', async () => {
    const items = await withBin()
    let asked = 0
    const query = async () => (asked++ === 0 ? bin : broken())

    const report = await run(items, {}, { recycleBin: { ...deps().recycleBin, query } })

    expect(brief(report.outcomes)).toEqual(['removed 3', 'removed 10', 'removed 20'])
  })

  it('reports administrator rows as failed when the administrator step throws', async () => {
    const items = await withBin()
    items[1].needsAdmin = true

    const report = await run(items, {}, { elevate: broken })

    expect(brief(report.outcomes)).toEqual([
      'removed 3',
      'failed could-not-delete 0',
      'removed 20'
    ])
  })

  it('shows a row as not checked when looking at it for review throws', async () => {
    const items = await withBin()
    let asked = 0
    facts.running = [
      {
        source: 'a setting',
        get text(): string {
          if (asked++ === 0) throw new Error('unreadable setting')
          return ''
        }
      }
    ]

    const checks = await checkSelection(items, ['bin', items[1].id, items[2].id], facts)

    expect(checks.flatMap((check) => check.failures.map((failure) => failure.check))).toEqual([
      'not-checked'
    ])
    expect(checks).toHaveLength(3)
  })

  it('removes only what was picked and reports the space', async () => {
    await tree.file('one/a.bin', 10)
    await tree.file('two/b.bin', 20)
    const items = [await row('one'), await row('two')]

    const report = await run(items, { ids: [items[0].id] })

    expect(brief(report.outcomes)).toEqual(['removed 10'])
    expect(await exists('one')).toBe(false)
    expect(await exists('two')).toBe(true)
    expect([report.freeBefore, report.freeAfter]).toEqual([1000, 1001])
    expect(report.stillReclaimable).toEqual({ notPicked: 20, needsAdmin: 0, inUse: 0, other: 0 })
  })

  it('deletes nothing in a dry run', async () => {
    await tree.file('one/a.bin', 10)
    bin = { count: 1, size: 5 }
    const items = [await row('one'), recycleBinRow(5)]

    const report = await run(items, { dryRun: true })

    expect(brief(report.outcomes)).toEqual(['would-remove 0', 'would-remove 0'])
    expect(await exists('one/a.bin')).toBe(true)
    expect(emptied).toEqual([])
    // A row that would go is not one that was skipped.
    expect(report.stillReclaimable).toEqual({ notPicked: 0, needsAdmin: 0, inUse: 0, other: 0 })
  })

  it('refuses an id that was not in the reviewed list and a row that is information only', async () => {
    await tree.file('one/a.bin', 10)
    await tree.file('two/b.bin', 20)
    const kept = await row('one', { risk: 'keep' })

    const report = await run([kept], { ids: [kept.id, tree.at('two').toLowerCase()] })

    expect(brief(report.outcomes)).toEqual(['skipped information-only 0', 'skipped not-listed 0'])
    expect(await exists('one/a.bin')).toBe(true)
    expect(await exists('two/b.bin')).toBe(true)
  })

  it('skips what fails a check, names why, and does the rest', async () => {
    await tree.file('busy/a.bin', 10)
    await tree.file('idle/b.bin', 20)
    facts.running = [{ source: 'editor.exe', text: tree.at('busy/a.bin') }]

    const report = await run([await row('busy'), await row('idle')])

    expect(brief(report.outcomes)).toEqual(['skipped in-use 0', 'removed 20'])
    expect(report.outcomes[0].detail).toBe('editor.exe')
    expect(await exists('busy/a.bin')).toBe(true)
    expect(report.stillReclaimable).toEqual({ notPicked: 0, needsAdmin: 0, inUse: 10, other: 0 })
  })

  it('asks about saved passwords one row at a time', async () => {
    await tree.file('profile/Login Data', 10)
    const items = [await row('profile')]

    const refused = await run(items)
    expect(brief(refused.outcomes)).toEqual(['skipped needs-confirmation 0'])
    expect(refused.outcomes[0].detail).toBe('saved passwords')
    expect(await exists('profile/Login Data')).toBe(true)

    const agreed = await run(items, { confirmed: [items[0].id] })
    expect(brief(agreed.outcomes)).toEqual(['removed 10'])
  })

  it('skips a folder that gained files after it was reviewed, unless it is a cache that rebuilds', async () => {
    await tree.file('notes/a.bin', 10)
    await tree.file('shaders/a.bin', 10)
    const items = [await row('notes'), await row('shaders', { rebuildableCache: true })]
    await tree.file('notes/new.bin', 1)
    await tree.file('shaders/new.bin', 1)

    const report = await run(items)

    expect(brief(report.outcomes)).toEqual(['skipped changed 0', 'removed 11'])
    expect(await exists('notes/new.bin')).toBe(true)
  })

  it('skips a folder that gained a junction after review and leaves the target alone', async () => {
    await tree.file('outside/keep.txt', 4)
    await tree.file('one/a.bin', 10)
    const items = [await row('one')]
    await symlink(tree.at('outside'), tree.at('one/alias'), 'junction')

    const report = await run(items)

    expect(brief(report.outcomes)).toEqual(['skipped link 0'])
    expect(await readdir(tree.at('outside'))).toEqual(['keep.txt'])
    expect(await exists('one/a.bin')).toBe(true)
  })

  it('never deletes a row that could only be read in part', async () => {
    await tree.file('one/a.bin', 10)

    const report = await run([await row('one', { complete: false })])

    expect(brief(report.outcomes)).toEqual(['skipped unreadable 0'])
    expect(await exists('one/a.bin')).toBe(true)
  })

  it('takes the other paths of a row with it, or nothing', async () => {
    await tree.file('session.jsonl', 10)
    await tree.file('session/tool.txt', 5)
    const item = await measureItem([tree.at('session.jsonl'), tree.at('session')], {
      name: 'Session',
      category: 'ai-sessions',
      kind: 'ai-claude',
      risk: 'check'
    })

    facts.running = [{ source: 'agent', text: tree.at('session') }]
    const refused = await run([item as GuidedItem])
    expect(brief(refused.outcomes)).toEqual(['skipped in-use 0'])
    expect(await exists('session.jsonl')).toBe(true)

    facts.running = []
    const done = await run([item as GuidedItem])
    expect(brief(done.outcomes)).toEqual(['removed 15'])
    expect([await exists('session.jsonl'), await exists('session')]).toEqual([false, false])
  })

  it('hands rows that need an administrator to one elevated step', async () => {
    await tree.file('mine/a.bin', 10)
    await tree.file('one/b.bin', 20)
    await tree.file('two/c.bin', 30)
    const items = [
      await row('mine'),
      await row('one', { needsAdmin: true }),
      await row('two', { needsAdmin: true })
    ]
    const asked: string[][] = []

    const report = await run(
      items,
      {},
      {
        elevate: async (rows) => {
          asked.push(rows.map((item) => item.name))
          return rows.map((item) => ({ id: item.id, outcome: 'removed', removedBytes: item.size }))
        }
      }
    )

    expect(asked).toEqual([['one', 'two']])
    expect(brief(report.outcomes)).toEqual(['removed 10', 'removed 20', 'removed 30'])
  })

  it('does not hand over an administrator row that already fails a check here', async () => {
    await tree.file('one/b.bin', 20)
    const items = [await row('one', { needsAdmin: true })]
    facts.references = [{ source: 'environment variable TOOLS', text: tree.at('one') }]
    const asked: string[] = []

    const report = await run(
      items,
      {},
      {
        elevate: async () => {
          asked.push('asked')
          return []
        }
      }
    )

    expect(brief(report.outcomes)).toEqual(['skipped referenced 0'])
    expect(asked).toEqual([])
  })

  it('reports administrator rows as skipped when Windows does not allow the step', async () => {
    await tree.file('one/b.bin', 20)
    const items = [await row('one', { needsAdmin: true })]

    const report = await run(items, {}, { elevate: async () => null })

    expect(brief(report.outcomes)).toEqual(['skipped needs-admin 0'])
    expect(report.stillReclaimable).toEqual({ notPicked: 0, needsAdmin: 20, inUse: 0, other: 0 })
    expect(await exists('one/b.bin')).toBe(true)
  })

  it('does not ask for administrator rights in a dry run', async () => {
    await tree.file('one/b.bin', 20)
    const asked: string[] = []

    const report = await run(
      [await row('one', { needsAdmin: true })],
      { dryRun: true },
      {
        elevate: async () => {
          asked.push('asked')
          return []
        }
      }
    )

    expect(brief(report.outcomes)).toEqual(['would-remove 0'])
    expect(asked).toEqual([])
  })

  it('empties the Recycle Bin of the reviewed drive only', async () => {
    bin = { count: 2, size: 500 }

    const report = await run([recycleBinRow(500)])

    expect(brief(report.outcomes)).toEqual(['removed 500'])
    expect(emptied).toEqual(['D'])
  })

  it('leaves a Recycle Bin that grew after review', async () => {
    bin = { count: 3, size: 700 }

    const report = await run([recycleBinRow(500)])

    expect(brief(report.outcomes)).toEqual(['skipped changed 0'])
    expect(emptied).toEqual([])
  })

  it('stops when cancelled and says what it did not do', async () => {
    await tree.file('one/a.bin', 10)
    await tree.file('two/b.bin', 20)
    const stop = new AbortController()

    const report = await run(
      [await row('one'), await row('two')],
      {},
      {
        signal: stop.signal,
        onProgress: (_id, done) => done === 1 && stop.abort()
      }
    )

    expect(brief(report.outcomes)).toEqual(['removed 10', 'skipped cancelled 0'])
    expect(await exists('two/b.bin')).toBe(true)
  })

  it('shows what each picked row would lose and why it cannot go', async () => {
    await tree.file('profile/Bookmarks', 10)
    await tree.file('work/draft.docx', 10)
    await tree.file('free/a.bin', 10)
    const items = [await row('profile'), await row('work'), await row('free')]

    const checks = await checkSelection(items, [items[0].id, items[1].id], facts)

    expect(checks.map((c) => [c.failures.map((f) => f.check), c.holds])).toEqual([
      [[], ['bookmarks']],
      [['documents'], []]
    ])
    expect(await exists('profile/Bookmarks')).toBe(true)
  })
})

function recycleBinRow(size: number): GuidedItem {
  return {
    id: 'recycle-bin:d',
    path: 'D:\\$Recycle.Bin',
    name: 'D:',
    category: 'recycle-bin',
    kind: 'recycle-bin',
    risk: 'check',
    size,
    lastChanged: 0,
    needsAdmin: false,
    rebuildableCache: false,
    complete: true
  }
}
