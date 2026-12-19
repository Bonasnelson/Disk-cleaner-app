import { createHash, randomUUID } from 'crypto'
import { readFile, rm, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import type { GuidedItem, ItemOutcome } from '../../shared/guided-types'
import { cleanUp, type CleanupDeps } from './cleanup'

/*
 * Rows that need an administrator are cleaned by a second copy of this app that
 * Windows starts with those rights. It is told which rows were reviewed, never
 * which paths to delete: it scans for itself and matches them up.
 */

const REQUEST_FLAG = '--guided-elevated='
const HASH_FLAG = '--guided-hash='
const REQUEST_NAME = /^guided-elevated-[0-9a-f-]{36}\.json$/
const RESULT_SUFFIX = '.result'
const OUTCOMES = ['removed', 'partial', 'skipped', 'failed']

interface ElevatedRequest {
  drive: string
  reviewed: Array<{ id: string; size: number; lastChanged: number }>
  confirmed: string[]
}

export interface ElevatedArguments {
  requestPath: string
  hash: string
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

export function elevatedArguments(argv: string[]): ElevatedArguments | null {
  const value = (flag: string): string | undefined =>
    argv.find((argument) => argument.startsWith(flag))?.slice(flag.length)
  const requestPath = value(REQUEST_FLAG)
  const hash = value(HASH_FLAG)
  if (!requestPath || !hash || !REQUEST_NAME.test(basename(requestPath))) return null
  return { requestPath, hash }
}

/** `launch` runs this app as administrator with the arguments and waits for it. */
export function elevateThroughWindows(options: {
  folder: string
  launch: (args: string[]) => Promise<void>
}): NonNullable<CleanupDeps['elevate']> {
  return async (rows, confirmed) => {
    const request: ElevatedRequest = {
      drive: rows[0].path.slice(0, 2),
      reviewed: rows.map(({ id, size, lastChanged }) => ({ id, size, lastChanged })),
      confirmed
    }
    const text = JSON.stringify(request)
    const requestPath = join(options.folder, `guided-elevated-${randomUUID()}.json`)
    const resultPath = requestPath + RESULT_SUFFIX
    await writeFile(requestPath, text, { flag: 'wx' })
    try {
      await options.launch([REQUEST_FLAG + requestPath, HASH_FLAG + sha256(text)])
      return outcomesFor(JSON.parse(await readFile(resultPath, 'utf-8')), rows)
    } catch {
      return null
    } finally {
      // A file left behind must not cost the answer that was just read.
      await Promise.allSettled([
        rm(requestPath, { force: true }),
        rm(resultPath, { force: true })
      ])
    }
  }
}

function outcomesFor(answer: unknown, rows: GuidedItem[]): ItemOutcome[] {
  if (!Array.isArray(answer)) throw new Error('No answer from the administrator step')
  return answer.filter(
    (entry: ItemOutcome) =>
      rows.some((row) => row.id === entry?.id) &&
      OUTCOMES.includes(entry.outcome) &&
      Number.isFinite(entry.removedBytes)
  )
}

function parseRequest(text: string): ElevatedRequest {
  const request = JSON.parse(text) as ElevatedRequest
  const valid =
    /^[a-z]:$/i.test(request.drive) &&
    Array.isArray(request.confirmed) &&
    request.confirmed.every((id) => typeof id === 'string') &&
    Array.isArray(request.reviewed) &&
    request.reviewed.every(
      (row) =>
        typeof row?.id === 'string' && Number.isFinite(row.size) && Number.isFinite(row.lastChanged)
    )
  if (!valid) throw new Error('Not a cleanup request')
  return request
}

/** Runs in the administrator copy. Throws, having deleted nothing, on a bad request. */
export async function runElevatedStep(
  { requestPath, hash }: ElevatedArguments,
  deps: {
    scan: (drive: string) => Promise<GuidedItem[]>
    cleanup: Omit<CleanupDeps, 'elevate'>
  }
): Promise<void> {
  const text = await readFile(requestPath, 'utf-8')
  if (sha256(text) !== hash) throw new Error('The cleanup request was changed')
  const request = parseRequest(text)

  const reviewed = new Map(request.reviewed.map((row) => [row.id, row]))
  const rows = (await deps.scan(request.drive)).flatMap((item) => {
    const seen = reviewed.get(item.id)
    // Compared against what the user saw, not against what is there now.
    return item.needsAdmin && seen
      ? [{ ...item, size: seen.size, lastChanged: seen.lastChanged }]
      : []
  })
  const report = await cleanUp(
    rows,
    { ids: rows.map((row) => row.id), confirmed: request.confirmed, dryRun: false },
    { ...deps.cleanup, elevate: null }
  )
  await writeFile(requestPath + RESULT_SUFFIX, JSON.stringify(report.outcomes), { flag: 'wx' })
}

const MACHINE_FOLDERS = `
$folder = { param($name) [Environment]::GetFolderPath($name) }
ConvertTo-Json -Compress @{
  SystemRoot = & $folder 'Windows'
  ProgramData = & $folder 'CommonApplicationData'
  ProgramFiles = & $folder 'ProgramFiles'
  'ProgramFiles(x86)' = & $folder 'ProgramFilesX86'
}
`

/**
 * The environment with the system folders as Windows reports them. A program
 * without administrator rights can change the variables this one inherits.
 */
export async function machineEnvironment(
  env: NodeJS.ProcessEnv,
  run: (script: string, env: NodeJS.ProcessEnv) => Promise<string>
): Promise<NodeJS.ProcessEnv> {
  const folders = JSON.parse(await run(MACHINE_FOLDERS, env)) as Record<string, string>
  if (!folders.SystemRoot || !folders.ProgramData || !folders.ProgramFiles)
    throw new Error('Windows did not report its folders')
  return {
    ...env,
    ...folders,
    windir: folders.SystemRoot,
    ALLUSERSPROFILE: folders.ProgramData,
    SystemDrive: folders.SystemRoot.slice(0, 2)
  }
}

/** PowerShell that asks Windows to run a program as administrator and waits for it. */
export function startAndWaitScript(exe: string, args: string[]): string {
  // PowerShell also ends a single-quoted string at a typographic quote.
  const literal = (text: string): string => `'${text.replace(/['‘’‚‛]/g, '$&$&')}'`
  // Start-Process joins the arguments with spaces, so each one carries its own quotes.
  const list = args.map((argument) => literal(`"${argument}"`)).join(',')
  return (
    `$ErrorActionPreference = 'Stop'; ` +
    `Start-Process -FilePath ${literal(exe)} -ArgumentList ${list} -Verb RunAs -Wait`
  )
}
