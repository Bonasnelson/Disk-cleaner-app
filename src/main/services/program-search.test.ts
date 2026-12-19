// Programs are started by name (powershell.exe, cmd.exe), with a real made-up program here.
import { execFile } from 'child_process'
import { copyFile } from 'fs/promises'
import { join } from 'path'
import { promisify } from 'util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import config from '../../../electron.vite.config'
import { madeUpTree, type MadeUpTree } from '../guided/providers/made-up-tree'

const run = promisify(execFile)
const NAME = 'tidy-planted-test.exe'

/** What the build puts on the first line of the app's main file, ahead of everything it loads. */
const { banner = '' } = config.main!.build!.rollupOptions!.output as { banner?: string }

describe.runIf(process.platform === 'win32')(
  'a program planted in the folder the app was started from',
  { timeout: 30_000 },
  () => {
    let tree: MadeUpTree
    beforeEach(async () => {
      tree = await madeUpTree('tidy-planted-')
      // Any harmless program will do; this one ships with Windows.
      await copyFile(join(process.env.SystemRoot!, 'System32', 'whoami.exe'), tree.at(NAME))
    })
    afterEach(() => tree.remove())

    /** What a fresh process started in that folder does; a test thread cannot change it. */
    async function started(firstLine: string): Promise<string> {
      const script = `${firstLine}
        try {
          require('child_process').execFileSync('${NAME}')
          console.log('ran')
        } catch (error) {
          console.log(error.code)
        }`
      // Some shells set this already, which would hide the problem. A copy of the
      // environment is case-sensitive, and Vitest passes the name on in capitals.
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => name.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'
        )
      )
      const { stdout } = await run(process.execPath, ['-e', script], { cwd: tree.root, env })
      return stdout.trim()
    }

    it('would run without the line the build adds', async () => {
      expect(await started('')).toBe('ran')
    })
    it('does not run after that line', async () => {
      expect(await started(banner)).toBe('ENOENT')
    })
  }
)
