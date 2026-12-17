import { describe, it, expect } from 'vitest'
import { protectedFolders, protectedReason } from './protected-paths'

const folders = protectedFolders(
  {
    SystemDrive: 'C:',
    SystemRoot: 'C:\\Windows',
    ProgramData: 'C:\\ProgramData',
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    USERPROFILE: 'C:\\Users\\sam',
    APPDATA: 'C:\\Users\\sam\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local',
    OneDrive: 'C:\\Users\\sam\\OneDrive'
  },
  {
    documents: 'D:\\Docs',
    pictures: 'C:\\Users\\sam\\Pictures',
    videos: 'C:\\Users\\sam\\Videos',
    music: 'C:\\Users\\sam\\Music',
    desktop: 'C:\\Users\\sam\\Desktop',
    downloads: 'C:\\Users\\sam\\Downloads'
  }
)

describe('protected paths', () => {
  it.each([
    'C:\\',
    'relative\\folder',
    'C:\\pagefile.sys',
    'D:\\hiberfil.sys',
    'C:\\Windows',
    'C:\\windows\\Temp\\anything',
    'C:\\ProgramData',
    'C:\\ProgramData\\Package Cache\\{guid}',
    'C:\\Program Files',
    'C:\\Users',
    'C:\\Users\\sam',
    'C:\\Users\\sam\\AppData',
    'C:\\Users\\sam\\AppData\\Local',
    'C:\\Users\\sam\\Downloads',
    'C:\\Users\\sam\\Desktop\\old-setup.exe',
    'C:\\Users\\sam\\OneDrive\\work',
    'C:\\Users\\sam\\Pictures\\2024',
    'D:\\Docs\\cache',
    'D:\\',
    'C:\\System Volume Information\\x',
    'C:\\$Recycle.Bin\\S-1-5-21'
  ])('refuses %s', (path) => {
    expect(protectedReason(path, folders)).not.toBeNull()
  })

  it.each([
    'C:\\Users\\sam\\AppData\\Local\\D3DSCache',
    'C:\\Users\\sam\\Downloads\\tool-setup.exe',
    'C:\\Users\\sam\\.gradle\\wrapper\\dists\\gradle-8.0',
    'C:\\$WinREAgent',
    'C:\\ProgramData\\NVIDIA Corporation\\Downloader',
    'C:\\Program Files\\LeftoverApp'
  ])('allows %s to be checked further', (path) => {
    expect(protectedReason(path, folders)).toBeNull()
  })
})
