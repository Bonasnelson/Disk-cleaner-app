import { win32 } from 'path'
import { isDeletionRoot } from '../services/deletion-path-policy'

export interface ProtectedFolders {
  windows: string
  programData: string
  /** Never deleted themselves, though something inside them may be. */
  roots: string[]
  /** The user's own files: nothing inside them is touched. */
  userContent: string[]
}

export type KnownFolder = 'documents' | 'pictures' | 'videos' | 'music' | 'desktop' | 'downloads'

/** `known` comes from Windows, which follows folders the user has moved. */
export function protectedFolders(
  env: NodeJS.ProcessEnv,
  known: Record<KnownFolder, string>
): ProtectedFolders {
  const windows = env.SystemRoot || 'C:\\Windows'
  const programData = env.ProgramData || 'C:\\ProgramData'
  const roots = [
    env.ProgramFiles,
    env['ProgramFiles(x86)'],
    env.USERPROFILE,
    env.APPDATA,
    env.LOCALAPPDATA,
    known.downloads
  ]
  const userContent = [
    known.documents,
    known.pictures,
    known.videos,
    known.music,
    known.desktop,
    env.OneDrive
  ]
  return {
    windows,
    programData,
    roots: roots.filter((folder): folder is string => !!folder),
    userContent: userContent.filter((folder): folder is string => !!folder)
  }
}

const comparable = (path: string): string =>
  win32
    .normalize(path)
    .replace(/[\\/]+$/, '')
    .toLowerCase()

/** True when `path` is `folder` or lies inside it. */
export function isWithin(path: string, folder: string): boolean {
  const child = comparable(path)
  const parent = comparable(folder)
  return child === parent || child.startsWith(parent + '\\')
}

const SYSTEM_FILES = /^(pagefile|hiberfil|swapfile)\.sys$/i
const SYSTEM_FOLDERS = /\\(system volume information|\$recycle\.bin)(\\|$)/i

/** Why this path must never be deleted, or null if the other checks may decide. */
export function protectedReason(path: string, folders: ProtectedFolders): string | null {
  if (isDeletionRoot(path)) return 'it is a drive or share root, or not a full path'
  if (SYSTEM_FILES.test(win32.basename(path))) return 'it is a Windows system file'
  if (SYSTEM_FOLDERS.test(comparable(path))) return 'it is a Windows system folder'
  if (isWithin(path, folders.windows)) return 'it is part of Windows'
  if (isWithin(path, win32.join(folders.programData, 'Package Cache')))
    return 'Windows needs it to repair and remove programs'
  if (folders.userContent.some((folder) => isWithin(path, folder)))
    return 'it is among your documents and photos'
  const fixed = [folders.windows, folders.programData, ...folders.roots, ...folders.userContent]
  if (fixed.some((folder) => isWithin(folder, path))) return 'it holds system or user folders'
  return null
}
