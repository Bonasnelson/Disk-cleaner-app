// Builds a made-up folder tree to try Guided Cleanup on, touching nothing real:
//   node scripts/made-up-guided-tree.mjs <new-folder> [--hold]
// then run the app with TIDY_DRIVE_TEST_TREE set to that folder.
// --hold keeps one file open, so it is reported as in use; stop with Ctrl+C.
import { existsSync, mkdirSync, openSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import process from 'node:process'
import { setInterval } from 'node:timers'

const [target, flag] = process.argv.slice(2)
if (!target) throw new Error('Give a new folder for the made-up tree')
const root = resolve(target)
if (existsSync(root)) throw new Error(`${root} already exists`)

const home = 'Users/me'
const local = `${home}/AppData/Local`
const roaming = `${home}/AppData/Roaming`
const old = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000)

function file(path, megabytes = 1, content) {
  const full = join(root, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content ?? Buffer.alloc(megabytes * 1024 * 1024))
  utimesSync(full, old, old)
  return full
}

// Safe caches and downloaded updates
file(`${local}/D3DSCache/shaders.bin`, 6)
file(`${local}/Ollama/updates_v2/OllamaSetup.bin`, 9)
file(`${local}/sample-app-updater/pending/update.bin`, 4)
file(`${home}/.cache/selenium/chromedriver/chromedriver.bin`, 2)
const held = file(`${local}/NVIDIA/DXCache/in-use.bin`, 3)

// Installers
file(`${home}/Downloads/ExampleSetup.exe`, 5)
file('drive/SWSetup/driver/setup.bin', 7)

// Left behind by removed programs, one holding saved passwords
file(`${roaming}/Old Photo Tool/cache/data.bin`, 3)
file(`${roaming}/Old Browser/User Data/Default/Login Data`, 0, 'made-up password file')

// A junction: the folder it leads to must survive
file('keep-me/important.txt', 0, 'this must survive')
const leftover = join(root, roaming, 'Old Game Launcher')
mkdirSync(leftover, { recursive: true })
file(`${roaming}/Old Game Launcher/cache.bin`, 2)
symlinkSync(join(root, 'keep-me'), join(leftover, 'saves'), 'junction')

// AI coding sessions
const project = join(root, home, 'code', 'sample-project')
mkdirSync(project, { recursive: true })
for (const [id, title] of [
  ['11111111-1111-4111-8111-111111111111', 'Add a login page'],
  ['22222222-2222-4222-8222-222222222222', 'Fix the date picker']
]) {
  const lines = [
    { type: 'user', cwd: project, message: { role: 'user', content: title } },
    { type: 'assistant', message: { role: 'assistant', content: 'x'.repeat(200_000) } }
  ]
  file(
    `${home}/.claude/projects/sample-project/${id}.jsonl`,
    0,
    lines.map((line) => JSON.stringify(line)).join('\n')
  )
}

console.log(root)
if (flag === '--hold') {
  openSync(held, 'r+')
  setInterval(() => {}, 1 << 30)
}
