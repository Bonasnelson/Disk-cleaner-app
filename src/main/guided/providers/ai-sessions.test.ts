import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { aiSessions } from './ai-sessions'
import { madeUpTree, type MadeUpTree } from './made-up-tree'

const FIRST = '11111111-1111-4111-8111-111111111111'
const SECOND = '22222222-2222-4222-8222-222222222222'
const TWO_HOURS = 2 * 60 * 60 * 1000

describe.skipIf(process.platform !== 'win32')('AI coding tool sessions', () => {
  let tree: MadeUpTree

  beforeEach(async () => {
    tree = await madeUpTree('guided-ai-')
  })

  afterEach(async () => {
    await tree.remove()
  })

  const scan = (over: Record<string, unknown> = {}) =>
    aiSessions({
      env: { USERPROFILE: tree.at('me'), TEMP: tree.at('Temp') },
      drive: tree.root[0],
      // Two hours from now, so the files just written count as finished sessions.
      now: Date.now() + TWO_HOURS,
      ...over
    })

  const lines = (...records: object[]): string =>
    records.map((record) => JSON.stringify(record)).join('\n') + '\n'

  it('lists one row per Claude session with everything that belongs to it', async () => {
    const transcript = lines(
      { type: 'user', cwd: tree.at('code/shop'), message: { content: 'please fix the cart' } },
      { type: 'ai-title', aiTitle: 'Fix the cart total' }
    )
    const project = 'me/.claude/projects/d--code-shop'
    const session = await tree.file(`${project}/${FIRST}.jsonl`, transcript)
    await tree.file(`${project}/${FIRST}/tool-results/out.txt`, 10)
    await tree.file(`Temp/claude/abc123/${FIRST}/scratchpad/note.txt`, 5)
    await tree.file(`${project}/memory/MEMORY.md`, 7)
    await tree.file('me/.claude/settings.json', 7)

    const { items, projects } = await scan()

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      path: session,
      name: 'Fix the cart total',
      category: 'ai-sessions',
      kind: 'ai-claude',
      risk: 'check',
      size: Buffer.byteLength(transcript) + 15,
      complete: true
    })
    expect(items[0].also?.sort()).toEqual(
      [tree.at(`${project}/${FIRST}`), tree.at(`Temp/claude/abc123/${FIRST}`)].sort()
    )
    expect(projects).toEqual([tree.at('code/shop')])
  })

  it('names a session after the first thing typed when it has no title', async () => {
    await tree.file(
      `me/.claude/projects/p/${FIRST}.jsonl`,
      lines(
        { type: 'user', message: { content: '<command-name>clear</command-name>' } },
        { type: 'user', message: { content: [{ type: 'text', text: 'why is the build slow' }] } }
      )
    )

    const { items } = await scan()

    expect(items.map((item) => item.name)).toEqual(['why is the build slow'])
  })

  it('lists Codex and Copilot sessions by the name or project they record', async () => {
    await tree.file(
      'me/.codex/sessions/2026/12/01/rollout-2026-12-01T10-00-00-abc.jsonl',
      lines({ type: 'session_meta', payload: { cwd: tree.at('code/garden') } })
    )
    await tree.file('me/.codex/memories/notes.md', 7)
    await tree.file(
      `me/.copilot/session-state/${SECOND}/workspace.yaml`,
      `id: ${SECOND}\ncwd: ${tree.at('code/shop')}\nname: "Add a search box"\n`
    )
    await tree.file('me/.copilot/session-state/locks/a.lock', 1)

    const { items, projects } = await scan()

    expect(items.map((item) => `${item.kind} ${item.name}`).sort()).toEqual([
      'ai-codex garden',
      'ai-copilot Add a search box'
    ])
    expect(projects.sort()).toEqual([tree.at('code/garden'), tree.at('code/shop')])
  })

  it('does not let a session written in the last hour be picked', async () => {
    await tree.file(
      `me/.claude/projects/p/${FIRST}.jsonl`,
      lines({ type: 'ai-title', aiTitle: 'Still going' })
    )

    const { items } = await scan({ now: Date.now() })

    expect(items.map((item) => item.risk)).toEqual(['keep'])
  })

  it('lists temporary folders that belong to no saved session', async () => {
    await tree.file(`Temp/claude/abc123/${SECOND}/scratchpad/a.txt`, 3)
    await tree.file('Temp/claude/s/067526877770/scratchpad/b.txt', 4)

    const { items } = await scan()

    expect(items.map((item) => `${item.kind} ${item.name} ${item.size}`).sort()).toEqual([
      'ai-temp 06752687 4',
      'ai-temp 22222222 3'
    ])
  })

  it('looks where the tool was told to keep its files', async () => {
    await tree.file(
      `elsewhere/projects/p/${FIRST}.jsonl`,
      lines({ type: 'ai-title', aiTitle: 'Moved' })
    )

    const { items } = await scan({
      env: {
        USERPROFILE: tree.at('me'),
        TEMP: tree.at('Temp'),
        CLAUDE_CONFIG_DIR: tree.at('elsewhere')
      }
    })

    expect(items.map((item) => item.name)).toEqual(['Moved'])
  })

  it('leaves out sessions on other drives', async () => {
    await tree.file(`me/.claude/projects/p/${FIRST}.jsonl`, lines({ type: 'ai-title' }))

    const { items } = await scan({ drive: tree.root[0].toUpperCase() === 'Q' ? 'R' : 'Q' })

    expect(items).toEqual([])
  })
})
