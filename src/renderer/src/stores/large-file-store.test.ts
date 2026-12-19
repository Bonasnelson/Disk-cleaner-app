import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLargeFileStore, visibleFiles } from './large-file-store'
import type { LargeFileEntry } from '@shared/types'

const NOW = Date.UTC(2027, 0, 1)
const DAY = 86_400_000

const file = (name: string, extension: string, daysOld: number): LargeFileEntry => ({
  path: `D:\\made-up\\${name}`,
  name,
  extension,
  size: 1,
  lastModified: NOW - daysOld * DAY
})

const holiday = file('Holiday film.MP4', '.mp4', 400)
const lecture = file('lecture.mp4', '.mp4', 10)
const backup = file('holiday backup.zip', '.zip', 500)
const files = [holiday, lecture, backup]
const all = { name: '', type: '', oldOnly: false }

describe('large file filters', () => {
  it.each([
    ['nothing set', all, files],
    ['part of a name, whatever its capitals', { ...all, name: ' HOLIDAY ' }, [holiday, backup]],
    ['a type', { ...all, type: '.mp4' }, [holiday, lecture]],
    ['not changed for over a year', { ...all, oldOnly: true }, [holiday, backup]],
    ['all three', { name: 'holiday', type: '.mp4', oldOnly: true }, [holiday]]
  ])('shows the files matching %s', (_case, filter, expected) => {
    expect(visibleFiles(files, filter, NOW)).toEqual(expected)
  })

  it('counts exactly a year as not yet over a year', () => {
    const filter = { ...all, oldOnly: true }
    expect(visibleFiles([file('a', '', 365)], filter, NOW)).toEqual([])
    expect(visibleFiles([file('b', '', 366)], filter, NOW)).toHaveLength(1)
  })

  describe('selection', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(NOW)
      useLargeFileStore.getState().reset()
      useLargeFileStore
        .getState()
        .setResult({ files, totalFilesScanned: 3, duration: 1, cancelled: false })
    })
    afterEach(() => vi.useRealTimers())

    const selected = () => [...useLargeFileStore.getState().selectedPaths]

    it('selects all of the shown files only', () => {
      useLargeFileStore.getState().setFilter({ type: '.zip' })
      useLargeFileStore.getState().selectAll()

      expect(selected()).toEqual([backup.path])
    })

    it('unticks a file that a filter hides, so it cannot be deleted unseen', () => {
      useLargeFileStore.getState().togglePath(lecture.path)
      useLargeFileStore.getState().togglePath(backup.path)

      useLargeFileStore.getState().setFilter({ oldOnly: true })
      expect(selected()).toEqual([backup.path])

      // Showing it again does not tick it again.
      useLargeFileStore.getState().setFilter({ oldOnly: false })
      expect(selected()).toEqual([backup.path])
    })

    it('drops the type filter when the last file of that type is deleted', () => {
      useLargeFileStore.getState().setFilter({ type: '.zip', oldOnly: true })
      useLargeFileStore.getState().removeDeletedFiles(new Set([backup.path]))

      // The type is no longer offered, so the box would read "All types".
      expect(useLargeFileStore.getState().filter).toEqual({ name: '', type: '', oldOnly: true })
    })

    it('keeps the type filter while a file of that type is left', () => {
      useLargeFileStore.getState().setFilter({ type: '.mp4' })
      useLargeFileStore.getState().removeDeletedFiles(new Set([lecture.path]))

      expect(useLargeFileStore.getState().filter.type).toBe('.mp4')
    })

    it('starts a new scan with no filter', () => {
      useLargeFileStore.getState().setFilter({ name: 'holiday', type: '.zip', oldOnly: true })
      useLargeFileStore.getState().reset()

      expect(useLargeFileStore.getState().filter).toEqual(all)
    })
  })
})
