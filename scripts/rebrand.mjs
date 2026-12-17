// Puts the product name from src/shared/brand.ts into user-visible text.
// Run after merging from the original project, or after changing the name:
//   node scripts/rebrand.mjs [--from "<old name>"] [file ...]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const root = path.resolve(import.meta.dirname, '..')
const read = (file) => readFileSync(path.join(root, file), 'utf8')

const args = process.argv.slice(2)
const from = args[0] === '--from' ? args.splice(0, 2)[1] : 'Kudu'
const name = /APP_NAME = '([^']+)'/.exec(read('src/shared/brand.ts'))[1]

const compact = (text) => text.replace(/\s+/g, '')
const slug = (text) => text.toLowerCase().replace(/\s+/g, '-')
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Order matters: names used as parts of file names lose their spaces first.
const codeRules = [
  [new RegExp(`\\b(?:${literal(from)}|${literal(compact(from))})(?=-)`, 'g'), compact(name)],
  [new RegExp(`\\b${literal(from)}\\b`, 'g'), name],
  [new RegExp(`\\b${literal(slug(from))}(?= --)`, 'g'), slug(name)],
  [new RegExp(`(?<=defaultPath: ['\`])${literal(slug(from))}`, 'g'), slug(name)]
]
// Translations add suffixes to the name, so no word boundaries here.
const textRules = [
  [/\s*https:\/\/(www\.)?usekudu\.com\/?/g, ''],
  [new RegExp(literal(from), 'g'), name]
]

const apply = (text, rules) => rules.reduce((result, [find, put]) => result.replace(find, put), text)

function walk(directory, match) {
  return readdirSync(path.join(root, directory), { recursive: true })
    .map((file) => `${directory}/${file.replaceAll('\\', '/')}`)
    .filter((file) => match.test(file))
}

const files = args.length
  ? args
  : [
      ...walk('src', /\.(ts|tsx|html)$|\/locales\/.*\.json$/),
      ...walk('rules', /\.json$/),
      'electron-builder.yml',
      'electron-builder.arm64.yml',
      'scripts/build-portable-zip.js',
      'scripts/release-artifacts.js',
      'scripts/package-smoke-test.js',
      'scripts/cli-smoke-test.sh',
      'scripts/deb-postinstall.sh'
    ].filter((file) => !/\.test\.tsx?$|shared\/brand\.ts$/.test(file))

let changed = 0
for (const file of files) {
  const before = read(file)
  const after = file.endsWith('.json')
    ? apply(before, textRules)
    : before
        .split('\n')
        .map((line) => (/^\s*(\/\/|\/?\*|#)/.test(line) ? line : apply(line, codeRules)))
        .join('\n')
  if (after === before) continue
  writeFileSync(path.join(root, file), after)
  changed++
}
process.stdout.write(`${name}: updated ${changed} of ${files.length} files\n`)
