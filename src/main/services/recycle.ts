import { shell } from 'electron'
import { assertRecyclable } from './recycle-limit'

/** The only way a file is moved to the Recycle Bin: it is kept there or not touched. */
export async function moveToRecycleBin(path: string): Promise<void> {
  await assertRecyclable(path)
  await shell.trashItem(path)
}
