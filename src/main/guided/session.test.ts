import { access } from 'fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CleanupReport, GuidedItem, GuidedProgress } from '../../shared/guided-types'
import type { SystemFacts } from './checks'
import { madeUpTree, type MadeUpTree } from './providers/made-up-tree'
import { measureItem } from './providers/measure'
import { createGuidedSession, type GuidedPc } from './session'

describe.skipIf(process.platform !== 'win32')('a guided clean-up from scan to report', () => {
  let tree: MadeUpTree
  let rows: GuidedItem[]
  let recorded: CleanupReport[]
  let errors: string[]

  beforeEach(async () => {
    tree = await madeUpTree('guided-session-')
    rows = []
    recorded = []
    errors = []
    for (const name of ['one', 'two']) {
      await tree.file(`${name}/a.bin`, 10)
      const item = await measureItem([tree.at(name)], {
        name,
        category: 'caches',
        kind: 'test-cache',
        risk: 'safe'
      })
      rows.push(item as GuidedItem)
    }
  })

  afterEach(async () => {
    await tree.remove()
  })

  const exists = (relative: string): Promise<boolean> =>
    access(tree.at(relative)).then(
      () => true,
      () => false
    )

  const facts = (): SystemFacts => ({
    protectedFolders: {
      windows: 'C:\\Windows',
      programData: 'C:\\ProgramData',
      roots: [],
      userContent: []
    },
    running: [],
    references: [],
    exclusions: [],
    findLocks: async () => []
  })

  const pc = (over: Partial<GuidedPc> = {}): GuidedPc => ({
    scan: async (_drive, { onProgress }) => {
      onProgress(tree.at('one'))
      return { items: [...rows], warnings: [], unavailable: [] }
    },
    facts: async () => facts(),
    cleanupDeps: (_drive, { signal, onProgress }) => ({
      facts: async () => facts(),
      recycleBin: {
        query: async () => ({ count: 0, size: 0 }),
        empty: async () => ({ payloadsFailed: 0 })
      },
      elevate: null,
      freeSpace: async () => 1000,
      signal,
      onProgress
    }),
    record: async (_items, report) => {
      recorded.push(report)
    },
    ...over
  })

  const session = (over: Partial<GuidedPc> = {}) =>
    createGuidedSession(pc(over), (message) => errors.push(message))

  const quiet = (): void => {}
  const request = (ids: string[], over: Record<string, unknown> = {}) => ({
    ids,
    confirmed: [],
    dryRun: false,
    ...over
  })

  it('cleans only rows of the list it scanned', async () => {
    const guided = session()
    await expect(guided.clean(request([rows[0].id]), quiet)).rejects.toThrow('Scan first')
    await guided.scan('c', quiet)
    const report = await guided.clean(request([rows[0].id, tree.at('elsewhere')]), quiet)

    expect(report.outcomes.map((o) => `${o.outcome} ${o.reason ?? ''}`.trim())).toEqual([
      'removed',
      'skipped not-listed'
    ])
    expect(await exists('one')).toBe(false)
    expect(await exists('two')).toBe(true)
    expect(recorded).toHaveLength(1)
  })

  it.each([
    ['no request', undefined],
    ['no dry-run choice', { ids: ['x'], confirmed: [] }],
    ['a word for the dry-run choice', { ids: ['x'], confirmed: [], dryRun: 'no' }],
    ['ids that are not text', { ids: [1], confirmed: [], dryRun: false }],
    ['no confirmations', { ids: ['x'], dryRun: false }]
  ])('refuses %s', async (_name, bad) => {
    const guided = session()
    await guided.scan('C', quiet)
    await expect(guided.clean(bad, quiet)).rejects.toThrow('not valid')
    expect(await exists('one')).toBe(true)
  })

  it.each(['', 'CD', '..', 'C:\\Users', 3])('refuses %j as a drive', async (drive) => {
    await expect(session().scan(drive, quiet)).rejects.toThrow('drive')
  })

  it('does not offer a removed row a second time', async () => {
    const guided = session()
    await guided.scan('C', quiet)
    await guided.clean(request([rows[0].id]), quiet)
    const again = await guided.clean(request([rows[0].id]), quiet)

    expect(again.outcomes[0].reason).toBe('not-listed')
  })

  it('keeps every row listed after a dry run', async () => {
    const guided = session()
    await guided.scan('C', quiet)
    await guided.clean(request([rows[0].id], { dryRun: true }), quiet)
    const real = await guided.clean(request([rows[0].id]), quiet)

    expect(real.outcomes[0].outcome).toBe('removed')
  })

  it('says how far the scan and the clean-up have got', async () => {
    const seen: GuidedProgress[] = []
    const guided = session()
    await guided.scan('C', (progress) => seen.push(progress))
    await guided.clean(
      request(
        rows.map((row) => row.id),
        { dryRun: true }
      ),
      (p) => seen.push(p)
    )

    expect(seen).toEqual([
      { stage: 'scan', path: tree.at('one') },
      { stage: 'clean', done: 1, total: 2 },
      { stage: 'clean', done: 2, total: 2 }
    ])
  })

  it('gives no list when the scan is cancelled, and drops the old one', async () => {
    let cancel = (): void => {}
    let first = true
    const guided = session({
      scan: async (_drive, { signal }) => {
        if (!first) cancel()
        first = false
        signal.throwIfAborted()
        return { items: [...rows], warnings: [], unavailable: [] }
      }
    })
    cancel = () => guided.cancel()
    await guided.scan('C', quiet)

    expect(await guided.scan('C', quiet)).toBeNull()
    await expect(guided.clean(request([rows[0].id]), quiet)).rejects.toThrow('Scan first')
  })

  it('gives no checks when checking is cancelled', async () => {
    let cancel = (): void => {}
    const guided = session({
      facts: async () => {
        cancel()
        return facts()
      }
    })
    cancel = () => guided.cancel()
    await guided.scan('C', quiet)

    expect(await guided.check([rows[0].id])).toBeNull()
  })

  it('does one thing at a time', async () => {
    let release = (): void => {}
    const guided = session({
      scan: () =>
        new Promise((resolve) => {
          release = () => resolve({ items: [], warnings: [], unavailable: [] })
        })
    })
    const scanning = guided.scan('C', quiet)

    await expect(guided.scan('C', quiet)).rejects.toThrow('already working')
    release()
    await scanning
  })

  it('still reports what was removed when the history cannot be written', async () => {
    const guided = session({
      record: async () => {
        throw new Error('disk full')
      }
    })
    await guided.scan('C', quiet)
    const report = await guided.clean(request([rows[0].id]), quiet)

    expect(report.outcomes[0].outcome).toBe('removed')
    expect(errors).toEqual(['Guided Cleanup could not be added to the history:'])
  })

  it('checks the picked rows without removing them', async () => {
    const guided = session()
    await guided.scan('C', quiet)

    expect(await guided.check([rows[0].id])).toEqual([{ id: rows[0].id, failures: [], holds: [] }])
    expect(await exists('one')).toBe(true)
  })

  describe('a run nobody is watching', () => {
    const add = async (name: string, over: Partial<GuidedItem>, file = 'a.bin'): Promise<void> => {
      await tree.file(`${name}/${file}`, 10)
      const item = await measureItem([tree.at(name)], {
        name,
        category: 'caches',
        kind: 'test-cache',
        risk: 'safe'
      })
      rows.push({ ...(item as GuidedItem), ...over })
    }
    const yes = async (): Promise<boolean> => true

    it('deletes only approved kinds rated safe that need no administrator', async () => {
      await add('unapproved', { category: 'developer' })
      await add('look-first', { risk: 'check' })
      await add('kept', { risk: 'keep' })
      await add('admin', { needsAdmin: true })
      await add('passwords', {}, 'Login Data')

      const run = await session().scheduled('C', ['caches'], yes)

      expect(await exists('one')).toBe(false)
      expect(await exists('two')).toBe(false)
      for (const name of ['unapproved', 'look-first', 'kept', 'admin', 'passwords']) {
        expect(await exists(name), name).toBe(true)
      }
      // Six rows can be freed (everything but the kept one), 10 bytes each.
      expect(run).toEqual({ found: 6, size: 60, picked: 3, removed: 2, freedBytes: 20 })
      expect(recorded).toHaveLength(1)
    })

    it('deletes nothing when nothing is approved', async () => {
      const run = await session().scheduled('C', [], yes)

      expect(await exists('one')).toBe(true)
      expect(await exists('two')).toBe(true)
      expect(run).toEqual({ found: 2, size: 20, picked: 0, removed: 0, freedBytes: 0 })
      expect(recorded).toEqual([])
    })

    it('deletes nothing once the schedule may no longer run', async () => {
      const run = await session().scheduled('C', ['caches'], async () => false)

      expect(await exists('one')).toBe(true)
      expect(run.removed).toBe(0)
    })

    it('leaves the reviewed list on screen without the rows it removed', async () => {
      await add('look-first', { risk: 'check' })
      const guided = session()
      await guided.scan('C', quiet)
      await guided.scheduled('C', ['caches'], yes)
      const report = await guided.clean(request([rows[0].id, rows[2].id], { dryRun: true }), quiet)

      expect(report.outcomes.map((o) => o.reason ?? o.outcome)).toEqual([
        'not-listed',
        'would-remove'
      ])
    })

    it('says it is busy while another step is working', async () => {
      let release = (): void => {}
      const guided = session({
        scan: () =>
          new Promise((resolve) => {
            release = () => resolve({ items: [], warnings: [], unavailable: [] })
          })
      })
      expect(guided.isBusy()).toBe(false)
      const scanning = guided.scan('C', quiet)

      expect(guided.isBusy()).toBe(true)
      await expect(guided.scheduled('C', ['caches'], yes)).rejects.toThrow('already working')
      release()
      await scanning
    })
  })

  it('records a clean-up in which everything went wrong', async () => {
    const guided = session({
      cleanupDeps: (drive, options) => ({
        ...pc().cleanupDeps(drive, options),
        facts: async () => {
          throw new Error('not available')
        }
      })
    })
    await guided.scan('C', () => {})

    const report = await guided.clean(
      { ids: rows.map((item) => item.id), confirmed: [], dryRun: false },
      () => {}
    )

    expect(report.outcomes.map((o) => o.reason)).toEqual(['not-checked', 'not-checked'])
    expect(recorded).toEqual([report])
  })
})
