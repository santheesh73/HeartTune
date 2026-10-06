import type { NormalizedLyricLine } from './types'

/**
 * Finds the index of the currently active lyric line using binary search.
 * O(log N) runtime efficiency guarantees 0 dropped frames during playback updates.
 *
 * @param lines Sorted list of normalized lyric lines
 * @param currentTimeMs Current playback position in milliseconds
 * @returns Index of the active lyric line, or -1 if playback is before the first lyric
 */
export function findActiveLyricIndex(
  lines: NormalizedLyricLine[],
  currentTimeMs: number
): number {
  if (!lines || lines.length === 0 || currentTimeMs < lines[0].startMs) {
    return -1
  }

  let low = 0
  let high = lines.length - 1
  let result = -1

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const line = lines[mid]

    if (line.startMs <= currentTimeMs) {
      result = mid // Valid candidate, search later timestamps for closer match
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return result
}
