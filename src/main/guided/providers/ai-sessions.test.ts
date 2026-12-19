import { access } from 'fs/promises'
import { pathToFileURL } from 'url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GuidedItem } from '../../../shared/guided-types'
import { cleanUp } from '../cleanup'
import { aiSessions } from './ai-sessions'
import { madeUpTree, type MadeUpTree } from './made-up-tree'

const FIRST = '11111111-1111-4111-8111-111111111111'
const SECOND = '22222222-2222-4222-8222-222222222222'
const TWO_HOURS = 2 * 60 * 60 * 1000
const ROAMING = 'me/AppData/Roaming'
const LOCAL = 'me/AppData/Local'

describe.skipIf(process.platform !== 'win32')('AI coding tool sessions', () => {
  let tree: MadeUpTree

  beforeEach(async () => {
    tree = await madeUpTree('guided-ai-')
  })

  afterEach(async () => {
    await tree.remove()
  })

  const env = () => ({
    USERPROFILE: tree.at('me'),
    TEMP: tree.at('Temp'),
    APPDATA: tree.at(ROAMING),
    LOCALAPPDATA: tree.at(LOCAL)
  })

  const scan = (over: Record<string, unknown> = {}) =>
    aiSessions({
      env: env(),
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

    await tree.file('moved/sessions/a.json', JSON.stringify({ title: 'Moved too' }))

    const { items } = await scan({
      env: {
        ...env(),
        CLAUDE_CONFIG_DIR: tree.at('elsewhere'),
        CONTINUE_GLOBAL_DIR: tree.at('moved')
      }
    })

    expect(items.map((item) => item.name).sort()).toEqual(['Moved', 'Moved too'])
  })

  it('leaves out sessions on other drives', async () => {
    await tree.file(`me/.claude/projects/p/${FIRST}.jsonl`, lines({ type: 'ai-title' }))

    const { items } = await scan({ drive: tree.root[0].toUpperCase() === 'Q' ? 'R' : 'Q' })

    expect(items).toEqual([])
  })

  const task = (say: string, text: string): string =>
    JSON.stringify([{ ts: 1, type: 'say', say, text }])

  /** One chat from each of the editors and tools that keep a file per chat. */
  async function otherChats(): Promise<void> {
    const code = `${ROAMING}/Code/User`
    await tree.file(
      `${code}/workspaceStorage/a1/workspace.json`,
      JSON.stringify({ folder: pathToFileURL(tree.at('code/shop')).href })
    )
    await tree.file(
      `${code}/workspaceStorage/a1/chatSessions/one.json`,
      JSON.stringify({ requests: [{ message: { text: 'why does the cart lose items' } }] })
    )
    // With no folder open, and kept as a log of changes where the title comes later.
    await tree.file(
      `${ROAMING}/Code - Insiders/User/globalStorage/emptyWindowChatSessions/two.jsonl`,
      lines(
        { kind: 0, v: { requests: [{ message: { text: 'hello' } }] } },
        { kind: 1, k: ['customTitle'], v: 'Pick a colour scheme' }
      )
    )
    await tree.file(
      `${code}/globalStorage/saoudrizwan.claude-dev/tasks/1700000000000/ui_messages.json`,
      task('task', 'add a dark mode')
    )
    await tree.file(
      `${ROAMING}/Cursor/User/globalStorage/rooveterinaryinc.roo-cline/tasks/r1/ui_messages.json`,
      task('text', 'rename the module')
    )
    const kilo = `${ROAMING}/Windsurf/User/globalStorage/kilocode.kilo-code/tasks/k1`
    await tree.file(`${kilo}/ui_messages.json`, task('text', 'write the readme'))
    await tree.file(`${kilo}/history_item.json`, JSON.stringify({ workspace: tree.at('code/site') }))
    await tree.file(
      'me/.continue/sessions/c1.json',
      JSON.stringify({
        sessionId: 'c1',
        title: 'Explain the build',
        workspaceDirectory: pathToFileURL(tree.at('code/tool')).href,
        history: []
      })
    )
    await tree.file('me/.continue/sessions/sessions.json', '[]')
    await tree.file(
      'me/.gemini/tmp/abc/chats/session-1.json',
      JSON.stringify({ messages: [{ id: '1', type: 'user', content: 'plan the trip' }] }, null, 2)
    )
    await tree.file(
      'me/.codeium/windsurf/cascade/w1.pb',
      Buffer.from([0, 1, 2, 255]).toString('latin1'),
      new Date(2026, 4, 17, 12)
    )
  }

  const listed = (items: GuidedItem[]): string[] =>
    items.map((item) => `${item.kind} ${item.name}`).sort()

  const clean = (items: GuidedItem[]) =>
    cleanUp(
      items,
      { ids: items.map((item) => item.id), confirmed: [], dryRun: false },
      {
        facts: async () => ({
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
        }),
        recycleBin: {
          query: async () => ({ count: 0, size: 0 }),
          empty: async () => ({ payloadsFailed: 0 })
        },
        elevate: null,
        freeSpace: async () => 0
      }
    )

  it('lists a chat from each of the other tools, to be looked at before removing', async () => {
    await otherChats()

    const { items, projects } = await scan()

    expect(listed(items)).toEqual([
      'ai-cline add a dark mode',
      'ai-continue Explain the build',
      'ai-gemini plan the trip',
      'ai-kilo write the readme',
      'ai-roo rename the module',
      'ai-vscode Pick a colour scheme',
      'ai-vscode why does the cart lose items',
      'ai-windsurf 2026-05-17'
    ])
    expect(items.map((item) => item.risk)).toEqual(Array(8).fill('check'))
    expect(projects.sort()).toEqual(
      [tree.at('code/shop'), tree.at('code/site'), tree.at('code/tool')].sort()
    )
  })

  it('removes the chats that were picked and leaves the rest', async () => {
    await otherChats()
    const { items } = await scan()
    const picked = items.filter((item) => ['ai-cline', 'ai-continue'].includes(item.kind))

    const report = await clean(picked)

    expect(report.outcomes.map((outcome) => outcome.outcome)).toEqual(['removed', 'removed'])
    expect(listed((await scan()).items)).toEqual(
      listed(items.filter((item) => !picked.includes(item)))
    )
    await expect(access(tree.at('me/.continue/sessions/sessions.json'))).resolves.toBeUndefined()
  })

  it('keeps a chat of another tool that was written in the last hour', async () => {
    await tree.file('me/.gemini/tmp/abc/chats/session-1.json', '{}')

    const { items } = await scan({ now: Date.now() })

    expect(items.map((item) => item.risk)).toEqual(['keep'])
  })

  it('names a chat it cannot read by its date', async () => {
    const day = new Date(2026, 2, 3, 12)
    await tree.file(
      `${ROAMING}/Code/User/globalStorage/emptyWindowChatSessions/cut.json`,
      '{"requests":[{"message":{"text":"why does',
      day
    )
    await tree.file(
      'me/.gemini/tmp/abc/chats/broken.json',
      Buffer.from([255, 254, 0, 1]).toString('latin1'),
      day
    )

    const { items } = await scan()

    expect(listed(items)).toEqual(['ai-gemini 2026-03-03', 'ai-vscode 2026-03-03'])
  })

  it('shows each chat database with its size and will not delete it', async () => {
    await tree.file(`${ROAMING}/Cursor/User/globalStorage/state.vscdb`, 100)
    await tree.file(`${ROAMING}/Cursor/User/globalStorage/state.vscdb-wal`, 20)
    await tree.file(`${LOCAL}/Ollama/db.sqlite`, 50)
    await tree.file('me/.local/share/opencode/opencode.db', 70)

    const { items } = await scan()

    expect(items.map((item) => `${item.kind} ${item.name} ${item.size} ${item.risk}`).sort()).toEqual(
      ['ai-cursor Cursor 120 keep', 'ai-ollama Ollama 50 keep', 'ai-opencode opencode 70 keep']
    )
    const report = await clean(items)
    expect(report.outcomes.map((outcome) => outcome.reason)).toEqual(
      Array(3).fill('information-only')
    )
    for (const item of items) await expect(access(item.path)).resolves.toBeUndefined()
  })
})
