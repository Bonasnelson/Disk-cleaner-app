import { join } from 'path'
import { describe, expect, it } from 'vitest'
import type { GuidedItem } from '../../shared/guided-types'
import { insideOnly, madeUpEnvironment, madeUpFolder } from './made-up-mode'

const FOLDER = 'C:\\made-up'

describe('the made-up folder tree used to try Guided Cleanup', () => {
  it('is off unless a folder is named', () => {
    expect(madeUpFolder({}, false)).toBeNull()
  })

  it('is ignored by a packaged build', () => {
    expect(madeUpFolder({ TIDY_DRIVE_TEST_TREE: FOLDER }, true)).toBeNull()
  })

  it('refuses a relative folder rather than scanning this PC', () => {
    expect(() => madeUpFolder({ TIDY_DRIVE_TEST_TREE: 'made-up' }, false)).toThrow('full path')
  })

  it('points every scanned location inside the folder', () => {
    const env = madeUpEnvironment(FOLDER, { SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\real' })
    const { SystemRoot, SystemDrive, ...rest } = env

    expect(SystemRoot).toBe('C:\\Windows')
    expect(SystemDrive).toBe(join(FOLDER, 'drive'))
    for (const value of Object.values(rest)) expect(value?.startsWith(FOLDER)).toBe(true)
    expect(env.USERPROFILE).toBe(join(FOLDER, 'Users', 'me'))
  })

  it('drops any row with a path outside the folder', () => {
    const row = (path: string, also?: string[]): GuidedItem => ({
      id: path,
      path,
      name: path,
      category: 'caches',
      kind: 'test-cache',
      risk: 'safe',
      size: 1,
      lastChanged: 0,
      needsAdmin: false,
      rebuildableCache: false,
      complete: true,
      ...(also ? { also } : {})
    })
    const bin: GuidedItem = { ...row('C:\\$Recycle.Bin'), category: 'recycle-bin' }
    const kept = insideOnly(
      [
        row('C:\\made-up\\a'),
        row('C:\\Users\\sam\\b'),
        row('C:\\made-up\\c', ['C:\\elsewhere']),
        row('C:\\made-up-other'),
        bin
      ],
      FOLDER
    )

    expect(kept.map((item) => item.path)).toEqual(['C:\\made-up\\a', 'C:\\$Recycle.Bin'])
  })
})
