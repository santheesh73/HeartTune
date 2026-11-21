import type { NormalizedLyricLine, LyricWord } from './types'

/**
 * Robust LRC & Word-by-Word Karaoke Parser for HeartTune
 * Accurately parses standard LRC, Enhanced LRC (ELRC), and LRCLIB lyricsfile formats
 * into NormalizedLyricLine[] with precise LyricWord[] timestamps.
 */

// Regex matching [mm:ss.xx] or [mm:ss.xxx] or [mm:ss:xx]
const LINE_TIMESTAMP_REGEX = /\[(\d{1,3}):(\d{2})(?:[.:](\d{2,3}))?\]/g

// Regex matching <mm:ss.xx> or <mm:ss.xxx> (Enhanced LRC word tags)
const WORD_TIMESTAMP_REGEX = /<(\d{1,3}):(\d{2})(?:[.:](\d{2,3}))?>/g

// Metadata tags like [ar:Artist], [ti:Title], [al:Album], [length:03:45]
const META_TAG_REGEX = /^\[(ti|ar|al|au|by|offset|length|re|ve):/i

function parseTimestampMs(minStr: string, secStr: string, msStr?: string): number {
  const minutes = parseInt(minStr, 10) || 0
  const seconds = parseInt(secStr, 10) || 0
  let ms = 0
  if (msStr) {
    ms = msStr.length === 2 ? parseInt(msStr, 10) * 10 : parseInt(msStr, 10)
  }
  return minutes * 60 * 1000 + seconds * 1000 + ms
}

/**
 * Parses word-level tags (<mm:ss.xx>) from an Enhanced LRC lyric line.
 * Preserves original Unicode text, Tamil characters, spacing, and punctuation.
 */
function parseEnhancedLrcWords(
  rawTextWithTags: string,
  lineStartMs: number,
  lineEndMs?: number
): { cleanText: string; words?: LyricWord[] } {
  if (!WORD_TIMESTAMP_REGEX.test(rawTextWithTags)) {
    return { cleanText: rawTextWithTags.trim(), words: undefined }
  }

  WORD_TIMESTAMP_REGEX.lastIndex = 0
  const rawWords: Array<{ text: string; startMs: number; endMs?: number }> = []
  let lastIndex = 0
  let lastTimeMs = lineStartMs
  let match: RegExpExecArray | null

  while ((match = WORD_TIMESTAMP_REGEX.exec(rawTextWithTags)) !== null) {
    const tagTime = parseTimestampMs(match[1], match[2], match[3])

    if (match.index > lastIndex) {
      const textPiece = rawTextWithTags.substring(lastIndex, match.index)
      if (textPiece.length > 0) {
        rawWords.push({
          text: textPiece,
          startMs: lastTimeMs,
          endMs: tagTime > lastTimeMs ? tagTime : undefined,
        })
      }
    }

    lastIndex = WORD_TIMESTAMP_REGEX.lastIndex
    lastTimeMs = tagTime
  }

  if (lastIndex < rawTextWithTags.length) {
    const trailingText = rawTextWithTags.substring(lastIndex)
    if (trailingText.length > 0) {
      rawWords.push({
        text: trailingText,
        startMs: lastTimeMs,
        endMs: lineEndMs && lineEndMs > lastTimeMs ? lineEndMs : undefined,
      })
    }
  }

  if (rawWords.length === 0) {
    return { cleanText: rawTextWithTags.replace(WORD_TIMESTAMP_REGEX, '').trim(), words: undefined }
  }

  // Format words with deterministic endMs
  const words: LyricWord[] = rawWords
    .map((w) => ({ ...w, text: w.text.trim() }))
    .filter((w) => w.text.length > 0)
    .map((w, idx, arr) => {
      let endMs = w.endMs
      if (!endMs || endMs <= w.startMs) {
        const nextWord = arr[idx + 1]
        endMs = nextWord ? nextWord.startMs : lineEndMs && lineEndMs > w.startMs ? lineEndMs : w.startMs + 400
      }
      return {
        id: `w-${idx}-${w.startMs}`,
        text: w.text,
        startMs: w.startMs,
        endMs: Math.max(w.startMs + 50, endMs),
      }
    })

  const cleanText = words.map((w) => w.text).join(' ').trim()
  return { cleanText, words: words.length > 0 ? words : undefined }
}

/**
 * Robust LRC Parser for HeartTune
 * Accurately parses standard and extended LRC formats into NormalizedLyricLine[].
 */
export function parseLrc(lrcContent: string): NormalizedLyricLine[] {
  if (!lrcContent || typeof lrcContent !== 'string') {
    return []
  }

  const lines = lrcContent.split(/\r?\n/)
  const parsedLines: Array<{ startMs: number; rawTextWithTags: string }> = []

  // Check for global [offset:+/-ms] tag to adjust playback synchronization
  let globalOffsetMs = 0
  for (let i = 0; i < lines.length; i++) {
    const offsetMatch = lines[i].trim().match(/^\[offset:\s*([+-]?\d+)\s*\]/i)
    if (offsetMatch) {
      globalOffsetMs = parseInt(offsetMatch[1], 10) || 0
      break
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim()
    if (!rawLine) continue

    // Skip metadata tags
    if (META_TAG_REGEX.test(rawLine)) {
      continue
    }

    // Collect all line timestamps (handles multiple line timestamps per line e.g. [00:10.00][00:20.00] Chorus)
    const timestamps: number[] = []
    let match: RegExpExecArray | null
    LINE_TIMESTAMP_REGEX.lastIndex = 0

    while ((match = LINE_TIMESTAMP_REGEX.exec(rawLine)) !== null) {
      const totalMs = parseTimestampMs(match[1], match[2], match[3]) + globalOffsetMs
      if (!isNaN(totalMs) && totalMs >= 0) {
        timestamps.push(totalMs)
      }
    }

    // Strip line timestamps to extract line payload (which may contain word tags <...>)
    const rawTextWithTags = rawLine.replace(LINE_TIMESTAMP_REGEX, '').trim()

    if (timestamps.length > 0 && rawTextWithTags) {
      for (const time of timestamps) {
        parsedLines.push({
          startMs: time,
          rawTextWithTags,
        })
      }
    }
  }

  if (parsedLines.length === 0) {
    return []
  }

  // Sort chronologically by startMs
  parsedLines.sort((a, b) => a.startMs - b.startMs)

  // Deduplicate exact same timestamp + text
  const deduped: Array<{ startMs: number; rawTextWithTags: string }> = []
  for (const item of parsedLines) {
    const last = deduped[deduped.length - 1]
    if (!last || last.startMs !== item.startMs || last.rawTextWithTags !== item.rawTextWithTags) {
      deduped.push(item)
    }
  }

  // Generate normalized lines with ID, calculated endMs, and optional word timestamps
  const result: NormalizedLyricLine[] = []
  for (let idx = 0; idx < deduped.length; idx++) {
    const current = deduped[idx]
    const next = deduped[idx + 1]

    // endMs is next line's startMs, or +4000ms if final line
    const endMs = next ? next.startMs : current.startMs + 4000

    const { cleanText, words } = parseEnhancedLrcWords(current.rawTextWithTags, current.startMs, endMs)

    result.push({
      id: `line-${idx}-${current.startMs}`,
      startMs: current.startMs,
      endMs,
      text: cleanText,
      words,
    })
  }

  return result
}

/**
 * Parses LRCLIB's structured YAML lyricsfile format.
 * Returns normalized lines with genuine word-by-word timestamps.
 */
export function parseLyricsfile(lyricsfileContent: string): NormalizedLyricLine[] {
  if (!lyricsfileContent || typeof lyricsfileContent !== 'string') {
    return []
  }

  const lines = lyricsfileContent.split(/\r?\n/)
  const result: NormalizedLyricLine[] = []
  let currentLine: {
    id: string
    text: string
    startMs: number
    endMs?: number
    words: Array<{ text: string; startMs: number; endMs?: number }>
  } | null = null
  let currentWord: { text: string; startMs: number; endMs?: number } | null = null
  let inWords = false

  const unquote = (s: string) => s.replace(/^['"]|['"]$/g, '')

  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed) continue

    // A top-level line entry: starts with "- text:"
    if (raw.startsWith('- text:') || (trimmed.startsWith('- text:') && !raw.startsWith('  ') && !raw.startsWith('\t'))) {
      inWords = false
      const match = trimmed.match(/^- text:\s*(.*)$/)
      const lineIdx = result.length
      currentLine = {
        id: `line-${lineIdx}`,
        text: match ? unquote(match[1].trim()) : '',
        startMs: 0,
        words: [],
      }
      result.push(currentLine as NormalizedLyricLine)
      currentWord = null
    } else if (currentLine && !inWords && trimmed.startsWith('start_ms:')) {
      currentLine.startMs = parseInt(trimmed.split(':')[1].trim(), 10) || 0
      currentLine.id = `line-${result.length - 1}-${currentLine.startMs}`
    } else if (currentLine && !inWords && trimmed.startsWith('end_ms:')) {
      currentLine.endMs = parseInt(trimmed.split(':')[1].trim(), 10)
    } else if (currentLine && trimmed === 'words:') {
      inWords = true
    } else if (currentLine && inWords) {
      if (trimmed.startsWith('- text:')) {
        const wordMatch = trimmed.match(/^- text:\s*(.*)$/)
        currentWord = {
          text: wordMatch ? unquote(wordMatch[1]) : '',
          startMs: 0,
        }
        currentLine.words.push(currentWord)
      } else if (currentWord && trimmed.startsWith('start_ms:')) {
        currentWord.startMs = parseInt(trimmed.split(':')[1].trim(), 10) || 0
      } else if (currentWord && trimmed.startsWith('end_ms:')) {
        currentWord.endMs = parseInt(trimmed.split(':')[1].trim(), 10)
      }
    }
  }

  if (result.length === 0) {
    return []
  }

  // Calculate word endMs for each word in the line
  for (let idx = 0; idx < result.length; idx++) {
    const line = result[idx]
    const nextLine = result[idx + 1]
    const lineEnd = line.endMs || (nextLine ? nextLine.startMs : line.startMs + 4000)
    line.endMs = lineEnd

    if (line.words && line.words.length > 0) {
      const wordsCount = line.words.length
      for (let wIdx = 0; wIdx < wordsCount; wIdx++) {
        const word = line.words[wIdx]
        const nextWord = line.words[wIdx + 1]
        let wordEnd = word.endMs

        if (!wordEnd || wordEnd <= word.startMs) {
          wordEnd = nextWord ? nextWord.startMs : lineEnd
        }

        word.id = `w-${idx}-${wIdx}`
        word.endMs = Math.max(word.startMs + 50, wordEnd)
      }
    } else {
      line.words = undefined
    }
  }

  return result
}

/**
 * Unified lyrics resolver: Combines structured lyricsfile and synced LRC formats.
 * Selects genuine word-by-word timestamps when available, falling back safely to line synchronization.
 */
export function parseUnifiedLyrics(
  syncedLyricsRaw?: string | null,
  lyricsfileRaw?: string | null
): { lines: NormalizedLyricLine[]; hasWordSync: boolean } {
  // 1. Try parsing lyricsfile YAML first (highest fidelity word timestamps)
  if (lyricsfileRaw && typeof lyricsfileRaw === 'string' && lyricsfileRaw.includes('words:')) {
    try {
      const yamlLines = parseLyricsfile(lyricsfileRaw)
      const hasWords = yamlLines.some((l) => Array.isArray(l.words) && l.words.length > 0)
      if (yamlLines.length > 0 && hasWords) {
        return { lines: yamlLines, hasWordSync: true }
      }
    } catch {
      // Fall through to LRC
    }
  }

  // 2. Try parsing standard or Enhanced LRC
  if (syncedLyricsRaw && typeof syncedLyricsRaw === 'string') {
    const lrcLines = parseLrc(syncedLyricsRaw)
    const hasWords = lrcLines.some((l) => Array.isArray(l.words) && l.words.length > 0)
    return { lines: lrcLines, hasWordSync: hasWords }
  }

  return { lines: [], hasWordSync: false }
}
