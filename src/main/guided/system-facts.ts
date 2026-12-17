import { readdir, readFile } from 'fs/promises'
import { join } from 'path'
import { execTracked, psUtf8 } from '../services/exec-utf8'
import type { Reference } from './checks'

type RunPowerShell = (script: string) => Promise<string>

// Single quotes only, so the script survives the Windows command line unchanged.
// Process paths of elevated programs are not visible without administrator rights.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$running = New-Object System.Collections.Generic.List[object]
$references = New-Object System.Collections.Generic.List[object]
function Add-Entry($list, $source, $text) {
  if ($text) { $list.Add([pscustomobject]@{ source = [string]$source; text = [string]$text }) }
}
function Expand-Value($value) { [Environment]::ExpandEnvironmentVariables([string]$value) }

foreach ($p in Get-CimInstance Win32_Process) {
  Add-Entry $running $p.Name $p.ExecutablePath
  Add-Entry $running $p.Name $p.CommandLine
}
foreach ($s in Get-CimInstance Win32_Service) {
  Add-Entry $running ('service ' + $s.Name) (Expand-Value $s.PathName)
}
foreach ($d in Get-CimInstance Win32_SystemDriver) {
  Add-Entry $running ('driver ' + $d.Name) $d.PathName
}

foreach ($scope in 'Machine', 'User') {
  $variables = [Environment]::GetEnvironmentVariables($scope)
  foreach ($name in $variables.Keys) {
    Add-Entry $references ('environment variable ' + $name) $variables[$name]
  }
}

$runKeys = @(
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run',
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\RunOnce',
  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce'
)
foreach ($path in $runKeys) {
  if (Test-Path -LiteralPath $path) {
    $key = Get-Item -LiteralPath $path
    foreach ($name in $key.GetValueNames()) {
      Add-Entry $references ('startup entry ' + $name) (Expand-Value $key.GetValue($name))
    }
  }
}

$shell = New-Object -ComObject WScript.Shell
$places = @(
  @{ path = $env:ProgramData + '\\Microsoft\\Windows\\Start Menu'; deep = $true },
  @{ path = $env:APPDATA + '\\Microsoft\\Windows\\Start Menu'; deep = $true },
  @{ path = $env:APPDATA + '\\Microsoft\\Internet Explorer\\Quick Launch'; deep = $true },
  @{ path = [Environment]::GetFolderPath('Desktop'); deep = $false },
  @{ path = [Environment]::GetFolderPath('CommonDesktopDirectory'); deep = $false }
)
foreach ($place in $places) {
  if (-not $place.path -or -not (Test-Path -LiteralPath $place.path)) { continue }
  foreach ($file in Get-ChildItem -LiteralPath $place.path -Recurse:$place.deep -Force -File) {
    if ($file.Extension -ne '.lnk') { continue }
    $link = $shell.CreateShortcut($file.FullName)
    Add-Entry $references ('shortcut ' + $file.Name) (@($link.TargetPath, $link.WorkingDirectory, $link.Arguments) -join ' | ')
  }
}

foreach ($task in Get-ScheduledTask) {
  foreach ($action in $task.Actions) {
    $parts = @($action.Execute, $action.Arguments, $action.WorkingDirectory) -join ' | '
    Add-Entry $references ('scheduled task ' + $task.TaskName) (Expand-Value $parts)
  }
}

ConvertTo-Json -Compress -Depth 3 @{ running = $running.ToArray(); references = $references.ToArray() }
`

async function powerShell(script: string): Promise<string> {
  const { stdout } = await execTracked(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psUtf8(script)],
    { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }
  )
  return stdout
}

/** Folders written in editor and build tool settings. A missing file holds nothing. */
async function settingsReferences(env: NodeJS.ProcessEnv): Promise<Reference[]> {
  const home = env.USERPROFILE as string
  const roaming = env.APPDATA as string
  const found: Reference[] = []

  const ifPresent = async <T>(read: Promise<T>): Promise<T | null> => {
    try {
      return await read
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }
  const add = async (
    source: string,
    path: string,
    decode: (text: string) => string = (text) => text
  ): Promise<void> => {
    const text = await ifPresent(readFile(path, 'utf-8'))
    if (text) found.push({ source, text: decode(text) })
  }

  for (const editor of ['Code', 'Code - Insiders', 'Cursor'])
    await add(`${editor} settings`, join(roaming, editor, 'User', 'settings.json'))
  // Java properties files escape the colon in C\: as well as the backslashes.
  await add('Gradle settings', join(home, '.gradle', 'gradle.properties'), (text) =>
    text.replace(/\\([:=])/g, '$1')
  )
  await add('Maven toolchains', join(home, '.m2', 'toolchains.xml'))
  const jetbrains = join(roaming, 'JetBrains')
  for (const product of (await ifPresent(readdir(jetbrains))) ?? [])
    await add(`${product} SDK list`, join(jetbrains, product, 'options', 'jdk.table.xml'), (text) =>
      text.replaceAll('$USER_HOME$', home)
    )
  return found
}

function fromVariables(env: NodeJS.ProcessEnv): Reference[] {
  return Object.entries(env).flatMap(([name, value]) =>
    value ? [{ source: `environment variable ${name}`, text: value }] : []
  )
}

/**
 * What is running and where folder paths are written down. A list that could not
 * be read completely is null, so the checks refuse instead of assuming.
 */
export async function collectSystemFacts(
  env: NodeJS.ProcessEnv,
  run: RunPowerShell = powerShell
): Promise<{ running: Reference[] | null; references: Reference[] | null }> {
  let windows: { running: Reference[]; references: Reference[] }
  try {
    windows = JSON.parse(await run(SCRIPT))
    if (!Array.isArray(windows.running) || !Array.isArray(windows.references))
      throw new Error('incomplete answer')
  } catch {
    return { running: null, references: null }
  }
  try {
    const references = [
      ...windows.references,
      ...fromVariables(env),
      ...(await settingsReferences(env))
    ]
    return { running: windows.running, references }
  } catch {
    return { running: windows.running, references: null }
  }
}
