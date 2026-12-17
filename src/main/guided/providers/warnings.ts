import { readdir } from 'fs/promises'
import { join } from 'path'
import type { GuidedWarning } from '../../../shared/guided-types'

// Activators and patchers that get round licences, a common way malware arrives.
const LICENCE_BYPASS =
  /(?<![a-z])(adobe[\s._-]*)?genp(?![a-z])|amtemu|amtlib|kmspico|kmsauto|kms[\s._-]*activator|keygen|microsoft[\s._-]*activation[\s._-]*scripts/i

const BUILT_IN = /^(windows|microsoft) defender/i

/** Installed programs, and names in the given folders, that look like such a tool. */
export async function licenceBypassWarning(options: {
  folders: string[]
  programs: string[]
}): Promise<GuidedWarning | null> {
  const names = options.programs.filter((name) => LICENCE_BYPASS.test(name))
  for (const folder of options.folders) {
    try {
      for (const entry of await readdir(folder)) {
        if (LICENCE_BYPASS.test(entry)) names.push(join(folder, entry))
      }
    } catch {
      // An absent folder has nothing to report.
    }
  }
  return names.length ? { kind: 'licence-bypass', names: [...new Set(names)] } : null
}

export function antivirusWarning(
  products: Array<{ name: string; realTimeProtection: boolean }>
): GuidedWarning | null {
  // Security Center can hold several registrations of one product.
  const byName = new Map<string, boolean>()
  for (const { name, realTimeProtection } of products) {
    byName.set(name, realTimeProtection || byName.get(name) === true)
  }
  const distinct = [...byName].map(([name, realTimeProtection]) => ({ name, realTimeProtection }))
  const added = distinct.filter((product) => !BUILT_IN.test(product.name))
  const protecting = distinct.filter((product) => product.realTimeProtection)
  const clash = added.length > 1 ? added : protecting.length > 1 ? protecting : null
  return clash ? { kind: 'two-antivirus', names: clash.map((product) => product.name) } : null
}
