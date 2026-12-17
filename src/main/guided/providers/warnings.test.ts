import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { madeUpTree, type MadeUpTree } from './made-up-tree'
import { antivirusWarning, licenceBypassWarning } from './warnings'

describe('licence bypass tools', () => {
  let tree: MadeUpTree

  beforeEach(async () => {
    tree = await madeUpTree('guided-warnings-')
  })

  afterEach(async () => {
    await tree.remove()
  })

  it('names the folders and programs that look like one', async () => {
    await tree.file('Downloads/AdobeGenP-3.4/GenP.exe')
    await tree.file('Downloads/KMS_Activator.zip')
    await tree.file('Downloads/Password Generator.exe')
    await tree.file('Downloads/GenPro Tools/a.txt')
    await tree.file('Downloads/Gen Photos/a.txt')

    const warning = await licenceBypassWarning({
      folders: [tree.at('Downloads'), tree.at('missing')],
      programs: ['KMSpico', 'Visual Studio']
    })

    expect(warning).toEqual({
      kind: 'licence-bypass',
      names: ['KMSpico', tree.at('Downloads/AdobeGenP-3.4'), tree.at('Downloads/KMS_Activator.zip')]
    })
  })

  it('says nothing when there is none', async () => {
    await tree.file('Downloads/holiday.jpg')

    expect(
      await licenceBypassWarning({ folders: [tree.at('Downloads')], programs: ['Notepad++'] })
    ).toBeNull()
  })
})

describe('two antivirus products', () => {
  const product = (name: string, realTimeProtection = false) => ({ name, realTimeProtection })

  it('warns about two products beside the one built into Windows', () => {
    expect(
      antivirusWarning([product('Windows Defender'), product('Avast'), product('Norton', true)])
    ).toEqual({ kind: 'two-antivirus', names: ['Avast', 'Norton'] })
  })

  it('warns when two are protecting at the same time', () => {
    expect(
      antivirusWarning([product('Windows Defender', true), product('Avast', true)])
    ).toEqual({ kind: 'two-antivirus', names: ['Windows Defender', 'Avast'] })
  })

  it('counts a product registered more than once as one', () => {
    expect(
      antivirusWarning([
        product('Windows Defender'),
        product('Avast', true),
        product('Avast', true)
      ])
    ).toBeNull()
    expect(
      antivirusWarning([product('Avast'), product('Norton', true), product('Avast')])
    ).toEqual({ kind: 'two-antivirus', names: ['Avast', 'Norton'] })
  })

  it('accepts one product with the Windows one standing by', () => {
    expect(antivirusWarning([product('Windows Defender'), product('Avast', true)])).toBeNull()
  })
})
