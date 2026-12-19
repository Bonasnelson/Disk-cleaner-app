// What "Analyze with Tidy Drive" passes to the app, on real made-up folders.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { analyzeArgument } from './explorer-menu'
import { madeUpTree, type MadeUpTree } from '../guided/providers/made-up-tree'

describe('analyzeArgument', () => {
  let tree: MadeUpTree

  beforeEach(async () => {
    tree = await madeUpTree('tidy-menu-')
  })
  afterEach(() => tree.remove())

  const asked = (path: string) => analyzeArgument(['Tidy Drive.exe', `--analyze=${path}`])

  it('takes a folder with spaces, & and non-English letters', async () => {
    await tree.file('Mes vidéos & été 写真/clip.mp4', 'x')
    const folder = tree.at('Mes vidéos & été 写真')
    expect(asked(folder)).toBe(folder)
  })

  it.each([
    ['no flag', ['Tidy Drive.exe', '--startup']],
    ['an empty value', ['Tidy Drive.exe', '--analyze=']],
    ['a relative path', ['Tidy Drive.exe', '--analyze=..']]
  ])('gives nothing for %s', (_case, argv) => {
    expect(analyzeArgument(argv)).toBeNull()
  })

  it('gives nothing for a missing folder or a file', async () => {
    await tree.file('notes.txt', 'x')
    expect(asked(tree.at('gone'))).toBeNull()
    expect(asked(tree.at('notes.txt'))).toBeNull()
  })

  it('gives nothing for a network path', () => {
    expect(asked('\\\\server\\share')).toBeNull()
    expect(asked('//server/share')).toBeNull()
  })

  describe.runIf(process.platform === 'win32')('on Windows', () => {
    it('refuses every path that starts with two separators, even to a real folder', () => {
      expect(asked(`\\\\?\\${tree.root}`)).toBeNull()
    })

    it('reads a drive root that arrives with a stray quote', () => {
      // "--analyze=C:\" reaches the program as --analyze=C:"
      const drive = tree.root.slice(0, 2)
      expect(asked(`${drive}"`)).toBe(`${drive}\\`)
    })
  })
})
