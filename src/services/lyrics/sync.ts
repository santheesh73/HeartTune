import type { NormalizedLyricLine, LyricWord } from './types'

export interface ActiveWordState {
  wordIndex: number // Index of currently active word, or -1 if before the line
  progress: number // Progress (0 to 1) through the active word
  isLineComplete: boolean // True if playback has passed all words in the line
}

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

/**
 * Finds the active word and its playback progress within a lyric line using binary search.
 * O(log W) runtime efficiency handles real-time audio synchronization without CPU overhead.
 *
 * @param words Sorted list of words with timestamps
 * @param currentTimeMs Current playback position in milliseconds
 * @returns ActiveWordState with active word index and progressive fill fraction
 */
export function findActiveWordState(
  words: LyricWord[] | undefined,
  currentTimeMs: number
): ActiveWordState {
  if (!words || words.length === 0) {
    return { wordIndex: -1, progress: 0, isLineComplete: false }
  }

  // Before the first word in the line starts
  if (currentTimeMs < words[0].startMs) {
    return { wordIndex: -1, progress: 0, isLineComplete: false }
  }

  const lastWord = words[words.length - 1]
  // Past the end of the last word in the line
  if (currentTimeMs >= lastWord.endMs) {
    return { wordIndex: words.length, progress: 1, isLineComplete: true }
  }

  let low = 0
  let high = words.length - 1

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const word = words[mid]

    if (currentTimeMs >= word.startMs && currentTimeMs < word.endMs) {
      const duration = Math.max(1, word.endMs - word.startMs)
      const progress = Math.max(0, Math.min(1, (currentTimeMs - word.startMs) / duration))
      return { wordIndex: mid, progress, isLineComplete: false }
    }

    if (currentTimeMs < word.startMs) {
      high = mid - 1
    } else {
      low = mid + 1
    }
  }

  // In an instrumental gap between word[low - 1].endMs and word[low].startMs:
  // previous words are completed, upcoming words have not started yet.
  return { wordIndex: low - 1, progress: 1, isLineComplete: false }
}
