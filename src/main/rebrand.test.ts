import { describe, it, expect } from 'vitest'
import { createHash } from 'crypto'
import { readdirSync, readFileSync } from 'fs'
import path from 'path'
import { load } from 'js-yaml'
import { APP_ID, APP_NAME } from '../shared/brand'

const ROOT = path.resolve(__dirname, '..', '..')
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf-8')

function files(directory: string, match: RegExp): string[] {
  return readdirSync(path.join(ROOT, directory), { recursive: true, encoding: 'utf-8' })
    .map((file) => `${directory}/${file.replace(/\\/g, '/')}`)
    .filter((file) => match.test(file))
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings)
  return []
}

describe('rebrand', () => {
  it('names the old product in no translated text', () => {
    const offenders = files('src/renderer/src/locales', /\.json$/).flatMap((file) =>
      strings(JSON.parse(read(file)))
        // The hidden cloud screens still name the endpoint they would talk to.
        .filter((text) => /kudu/i.test(text.replaceAll('cloud.usekudu.com', '')))
        .map((text) => `${file}: ${text}`)
    )
    expect(offenders).toEqual([])
  })

  it('names the old product in no code that reaches the user', () => {
    const shown = [
      /\bKudu\b/,
      /(?<![.\w])usekudu\.com/,
      /adventdevinc\/kudu/i,
      /\bkudu --/,
      /defaultPath: ['`]kudu/,
      /['"]kudu['"],\s*['"]?name|>kudu</
    ]
    const offenders = [...files('src', /\.(ts|tsx|html)$/), ...files('rules', /\.json$/)]
      .filter((file) => !/\.test\.tsx?$|shared\/brand\.ts$/.test(file))
      .flatMap((file) =>
        read(file)
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
          .filter((line) => shown.some((pattern) => pattern.test(line)))
          .map((line) => `${file}: ${line.trim()}`)
      )
    expect(offenders).toEqual([])
  })

  it('ships under the new name and id', () => {
    const config = load(read('electron-builder.yml')) as any
    const manifest = JSON.parse(read('package.json'))
    expect(config.appId).toBe(APP_ID)
    expect(config.productName).toBe(APP_NAME)
    expect(manifest.productName).toBe(APP_NAME)
    const { name, description, author, homepage, repository, bugs } = manifest
    expect(JSON.stringify([config, name, description, author, homepage, repository, bugs])).not.toMatch(
      /kudu/i
    )
  })

  it('keeps the original licence and copyright, and ships the licence', () => {
    const config = load(read('electron-builder.yml')) as any
    expect(read('LICENSE')).toContain('Copyright (c) 2026 Advent Development Inc')
    expect(config.copyright).toContain('Advent Development Inc')
    expect(config.extraResources).toContainEqual({ from: 'LICENSE', to: 'LICENSE.txt' })
  })

  it('ships none of the original icon files', () => {
    // SHA-256 prefixes of the artwork in the Kudu 3.16.0 import.
    const original = [
      '7d71882e2ae30f2e', 'e0ad197a3f308dc2', '8308ac7a6d848853', '652236e908e910b5',
      '4b2ad6459e3d8878', '47c0c957d8388aff', '1a14f118d3a9fcde', '61646d8c177d4554',
      '59cda8f174095c7a', '2e7bd5ec69dd9263', '512475e68d6a6a1e', '2594b1e2711a8d39',
      '145bf89647069a51', '2e6a83360baa8aa0', 'a09b8984c3abd162', '72756296dc9b3f60',
      '4e273252cd64e9f5', '6de2d000216ef36b', 'a2a972082015f556'
    ]
    const icons = ['resources', 'src/renderer/src/assets'].flatMap((directory) =>
      readdirSync(directory, { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.(png|ico|icns|gif)$/.test(file))
        .map((file) => path.join(directory, file))
    )
    expect(icons.length).toBeGreaterThan(0)
    const unchanged = icons.filter((file) =>
      original.includes(createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16))
    )
    expect(unchanged).toEqual([])
  })
})
