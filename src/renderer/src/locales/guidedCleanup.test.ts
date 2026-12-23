import { describe, expect, it } from 'vitest'
import { LOCATIONS } from '../../../main/guided/providers/locations'
import en from './en/guidedCleanup.json'

const text = en as unknown as Record<string, Record<string, unknown>>

// Kinds that do not come from a fixed location.
const found = [
  'recycle-bin',
  'removed-program',
  'ai-claude',
  'ai-codex',
  'ai-copilot',
  'ai-temp',
  'ai-vscode',
  'ai-cline',
  'ai-roo',
  'ai-kilo',
  'ai-continue',
  'ai-gemini',
  'ai-windsurf',
  'ai-cursor',
  'ai-ollama',
  'ai-opencode',
  'unused-program',
  'game-shader-cache',
  'runtime-python',
  'runtime-java',
  'runtime-node'
]

const groups: Record<string, string[]> = {
  categories: [
    'updates',
    'developer',
    'caches',
    'installers',
    'leftovers',
    'ai-sessions',
    'recycle-bin',
    'programs',
    'runtimes'
  ],
  categoryHints: [
    'updates',
    'developer',
    'caches',
    'installers',
    'leftovers',
    'ai-sessions',
    'recycle-bin',
    'programs',
    'runtimes'
  ],
  risks: ['safe', 'check', 'keep'],
  reasons: [
    'protected',
    'link',
    'in-use',
    'locked',
    'referenced',
    'unsaved-work',
    'database',
    'documents',
    'excluded',
    'unreadable',
    'not-checked',
    'not-listed',
    'information-only',
    'needs-confirmation',
    'changed',
    'needs-admin',
    'could-not-delete',
    'cancelled'
  ],
  outcomes: ['removed', 'would-remove', 'partial', 'skipped', 'failed'],
  secrets: ['bookmarks', 'keys', 'saved passwords'],
  unavailable: ['leftovers', 'runtimes', 'programs', 'antivirus'],
  errors: ['scan', 'check', 'clean']
}

describe('Guided Cleanup text', () => {
  it('says for every kind of row what it is and what deleting it does', () => {
    const kinds = new Set([...LOCATIONS.map((location) => location.kind), ...found])
    const missing = [...kinds].filter((kind) => {
      const entry = text.kinds[kind] as { what?: string; effect?: string } | undefined
      return !entry?.what || !entry.effect
    })
    expect(missing).toEqual([])
  })

  it.each(Object.entries(groups))('has a text for every %s value', (group, keys) => {
    expect(keys.filter((key) => !text[group]?.[key])).toEqual([])
  })

  it('never shows the upstream product name', () => {
    expect(JSON.stringify(en)).not.toMatch(/kudu/i)
  })
})
