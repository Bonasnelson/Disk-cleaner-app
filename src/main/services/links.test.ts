import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, realpath, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { isLink } from './links'
import { LINK_FORMS, makeJunction, removeMadeUp, shortName } from './made-up-links'

// Every test works on made-up folders in its own temporary folder. Making a junction starts
// Windows tools, which can be slow when the whole suite runs.
describe.skipIf(process.platform !== 'win32')('isLink', { timeout: 30_000 }, () => {
  let root: string

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'links-')))
    await mkdir(join(root, 'a folder with a long name'))
    await writeFile(join(root, 'file.txt'), 'x')
  })

  afterEach(() => removeMadeUp(root))

  it.each(LINK_FORMS)('is true for a %s junction', async (form) => {
    makeJunction(join(root, 'a folder with a long name'), join(root, 'alias'), form)
    expect(await isLink(join(root, 'alias'))).toBe(true)
    expect(await isLink(join(root, 'ALIAS'))).toBe(true)
  })

  it('is false for a folder, a file and a drive', async () => {
    expect(await isLink(join(root, 'a folder with a long name'))).toBe(false)
    expect(await isLink(join(root, 'file.txt'))).toBe(false)
    expect(await isLink(root.slice(0, 3))).toBe(false)
  })

  it('does not take a short 8.3 name for a link', async (ctx) => {
    const short = shortName(join(root, 'a folder with a long name'))
    if (!short.includes('~')) ctx.skip('this drive does not make short names')
    expect(await isLink(short)).toBe(false)
  })

  it.each(LINK_FORMS)('still sees a %s junction given by its short name', async (form, ctx) => {
    const link = join(root, 'a link with a long name')
    makeJunction(join(root, 'a folder with a long name'), link, form)
    const short = join(root, shortName(link).split('\\').at(-1)!)
    if (!short.includes('~')) ctx.skip('this drive does not make short names')
    expect(await isLink(short)).toBe(true)
  })

  it.each(LINK_FORMS)('is not misled by a %s junction to the folder beside it', async (form) => {
    const folder = join(root, 'a folder with a long name')
    const link = join(root, 'a link with a long name')
    makeJunction(folder, link, form)
    expect(await isLink(folder)).toBe(false)
    expect(await isLink(link)).toBe(true)
  })

  it('fails for a path that does not exist', async () => {
    await expect(isLink(join(root, 'missing'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
