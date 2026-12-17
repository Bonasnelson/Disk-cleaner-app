import { execTracked, psUtf8 } from '../../services/exec-utf8'
import { readInstalledPrograms } from '../../services/uninstall-leftovers'

export interface Inventory {
  programs: Array<{ displayName: string; publisher: string; installLocation: string }>
  storeApps: Array<{ name: string; installLocation: string }>
  /** Python installs registered as PEP 514 describes. */
  pythons: Array<{ version: string; path: string }>
}

type RunPowerShell = (script: string) => Promise<string>

// Single quotes only, so the script survives the Windows command line unchanged.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$storeApps = @(Get-AppxPackage | ForEach-Object {
  [pscustomobject]@{ name = [string]$_.Name; installLocation = [string]$_.InstallLocation }
})
$pythons = New-Object System.Collections.Generic.List[object]
foreach ($root in 'HKLM:\\SOFTWARE\\Python', 'HKLM:\\SOFTWARE\\WOW6432Node\\Python', 'HKCU:\\Software\\Python') {
  if (-not (Test-Path -LiteralPath $root)) { continue }
  foreach ($company in Get-ChildItem -LiteralPath $root) {
    foreach ($tag in Get-ChildItem -LiteralPath $company.PSPath) {
      $install = Join-Path $tag.PSPath 'InstallPath'
      if (-not (Test-Path -LiteralPath $install)) { continue }
      $path = (Get-Item -LiteralPath $install).GetValue('')
      $version = $tag.GetValue('SysVersion')
      if (-not $version) { $version = $tag.PSChildName }
      if ($path) { $pythons.Add([pscustomobject]@{ version = [string]$version; path = [string]$path }) }
    }
  }
}
ConvertTo-Json -Compress -Depth 3 @{ storeApps = $storeApps; pythons = $pythons.ToArray() }
`

async function powerShell(script: string): Promise<string> {
  const { stdout } = await execTracked(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psUtf8(script)],
    { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }
  )
  return stdout
}

/** Everything Windows counts as installed. Throws rather than return part of it. */
export async function readInventory(
  programs: () => Promise<Inventory['programs']> = readInstalledPrograms,
  run: RunPowerShell = powerShell
): Promise<Inventory> {
  const [installed, answer] = await Promise.all([programs(), run(SCRIPT)])
  const { storeApps, pythons } = JSON.parse(answer)
  if (!Array.isArray(storeApps) || !Array.isArray(pythons))
    throw new Error('Incomplete software inventory')
  return { programs: installed, storeApps, pythons }
}
