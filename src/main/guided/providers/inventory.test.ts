import { describe, expect, it } from 'vitest'
import { readInventory } from './inventory'

const programs = async () => [{ displayName: 'Paint Shed', publisher: '', installLocation: '' }]

describe('installed software inventory', () => {
  it('joins the installed programs with Store apps and Python installs', async () => {
    const inventory = await readInventory(programs, async () =>
      JSON.stringify({
        storeApps: [{ name: 'Contoso.WeatherBox', installLocation: 'C:\\a' }],
        pythons: [{ version: '3.12', path: 'C:\\Python312\\' }]
      })
    )

    expect(inventory).toEqual({
      programs: await programs(),
      storeApps: [{ name: 'Contoso.WeatherBox', installLocation: 'C:\\a' }],
      pythons: [{ version: '3.12', path: 'C:\\Python312\\' }]
    })
  })

  // An empty or half-read list would make installed programs look removed.
  it.each([
    ['PowerShell fails', async () => Promise.reject(new Error('failed'))],
    ['the answer is cut short', async () => '{"storeApps":[{"name":"a"'],
    ['the Store list is missing', async () => '{"pythons":[]}']
  ])('fails when %s', async (_case, run) => {
    await expect(readInventory(programs, run)).rejects.toThrow()
  })
})
