const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { existsSync, mkdtempSync } = require('node:fs')
const { rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { getPath7za } = require('app-builder-lib/out/toolsets/7zip')

async function main() {
  // Installing/uninstalling changes registry state. Run only on disposable hosted CI.
  assert.equal(process.platform, 'win32')
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
  assert(['x64', 'arm64'].includes(process.arch))
  const version = require('../package.json').version
  const suffix = process.arch === 'arm64' ? '-arm64' : ''
  const installer = path.resolve('dist', `TidyDrive-Setup-${version}${suffix}.exe`)

  const temporary = mkdtempSync(path.join(tmpdir(), 'kudu-windows-smoke-'))
  const installed = path.join(temporary, 'installed')
  const portable = path.join(temporary, 'portable')
  const run = (file, args) => {
    const result = spawnSync(file, args, {
      cwd: tmpdir(),
      encoding: 'utf8',
      timeout: 120_000,
      windowsHide: true
    })
    assert.ifError(result.error)
    assert.equal(result.status, 0, `${file}: ${result.stdout}\n${result.stderr}`)
  }
  const smoke = (directory, isPortable) => {
    const resources = path.join(directory, 'resources')
    assert.equal(existsSync(path.join(resources, 'portable.json')), isPortable)
    // There is no update feed, so the package must not point at one.
    assert.equal(existsSync(path.join(resources, 'app-update.yml')), false)
    run(process.execPath, [
      path.resolve(__dirname, 'package-smoke-test.js'),
      path.join(directory, 'Tidy Drive.exe')
    ])
  }
  try {
    run(installer, ['/S', `/D=${installed}`])
    smoke(installed, false)
    // Reinstall over the top, as an upgrade would, retaining native architecture.
    run(installer, ['/S', '--updated', `/D=${installed}`])
    smoke(installed, false)
    const zip = path.resolve('dist', `TidyDrive-Portable-${version}-${process.arch}.zip`)
    run(await getPath7za(), ['x', zip, `-o${portable}`, '-y'])
    smoke(portable, true)
    console.log(`Windows ${process.arch} install, reinstall, and portable ZIP passed`)
  } finally {
    const uninstaller = path.join(installed, 'Uninstall Tidy Drive.exe')
    if (existsSync(uninstaller)) run(uninstaller, ['/S', `_?=${installed}`])
    assert.equal(path.dirname(temporary), path.resolve(tmpdir()))
    await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
