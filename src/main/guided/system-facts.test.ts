import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collectSystemFacts } from './system-facts'

const windowsAnswer = JSON.stringify({
  running: [{ source: 'tool.exe', text: 'C:\\Apps\\tool.exe --cache C:\\Cache\\tool' }],
  references: [{ source: 'shortcut Editor.lnk', text: 'C:\\Apps\\editor.exe | C:\\Projects' }]
})

let home: string
let env: NodeJS.ProcessEnv

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'tidy-facts-'))
  env = { USERPROFILE: home, APPDATA: join(home, 'Roaming'), JAVA_HOME: 'C:\\Java\\jdk-21' }
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(home, path, '..'), { recursive: true })
  await writeFile(join(home, path), content)
}

async function referenceTexts(): Promise<string> {
  const facts = await collectSystemFacts(env, async () => windowsAnswer)
  return (facts.references ?? []).map((reference) => reference.text).join('\n')
}

describe('collectSystemFacts', () => {
  it('passes on what Windows reports and adds the environment variables', async () => {
    const facts = await collectSystemFacts(env, async () => windowsAnswer)

    expect(facts.running).toEqual([
      { source: 'tool.exe', text: 'C:\\Apps\\tool.exe --cache C:\\Cache\\tool' }
    ])
    expect(facts.references).toContainEqual({
      source: 'shortcut Editor.lnk',
      text: 'C:\\Apps\\editor.exe | C:\\Projects'
    })
    expect(facts.references).toContainEqual({
      source: 'environment variable JAVA_HOME',
      text: 'C:\\Java\\jdk-21'
    })
  })

  it('reads folders written in editor and build tool settings', async () => {
    await put('Roaming/Code/User/settings.json', '{ "python.path": "C:\\\\Py312\\\\python.exe" }')
    await put('.gradle/gradle.properties', 'org.gradle.java.home=C\\:\\\\Jdks\\\\temurin-17')
    await put('.m2/toolchains.xml', '<jdkHome>C:\\Jdks\\zulu-11</jdkHome>')
    await put(
      'Roaming/JetBrains/IntelliJIdea2026.1/options/jdk.table.xml',
      '<homePath value="$USER_HOME$/.jdks/corretto-21" />'
    )

    const texts = await referenceTexts()

    expect(texts).toContain('C:\\\\Py312\\\\python.exe')
    expect(texts).toContain('C:\\\\Jdks\\\\temurin-17')
    expect(texts).toContain('C:\\Jdks\\zulu-11')
    expect(texts).toContain(`${home}/.jdks/corretto-21`)
  })

  it('refuses to guess when a settings file cannot be read', async () => {
    await mkdir(join(home, '.gradle', 'gradle.properties'), { recursive: true })

    const facts = await collectSystemFacts(env, async () => windowsAnswer)

    expect(facts.references).toBeNull()
    expect(facts.running).toHaveLength(1)
  })

  it.each([
    ['PowerShell fails', () => Promise.reject(new Error('blocked by policy'))],
    ['the answer is cut off', async () => '{"running":['],
    ['the answer has no lists', async () => '{}']
  ])('knows nothing when %s', async (_name, run) => {
    const facts = await collectSystemFacts(env, run)

    expect(facts).toEqual({ running: null, references: null })
  })
})

// Booleans only: the real lists hold command lines and variables that may be secret.
describe.skipIf(process.platform !== 'win32')('collectSystemFacts on this Windows', () => {
  it('sees this process running and reads the saved references', async () => {
    const facts = await collectSystemFacts(process.env)

    const exe = process.execPath.toLowerCase()
    expect(facts.running?.some((entry) => entry.text.toLowerCase().includes(exe))).toBe(true)
    expect(facts.references?.some((entry) => entry.source.startsWith('shortcut '))).toBe(true)
    expect(facts.references?.some((entry) => entry.source.startsWith('scheduled task '))).toBe(true)
  }, 90_000)
})
