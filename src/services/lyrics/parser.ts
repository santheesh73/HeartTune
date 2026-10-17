import type { NormalizedLyricLine } from './types'

/**
 * Robust LRC Parser for HeartTune
 * Accurately parses standard and extended LRC formats into NormalizedLyricLine[].
 */
export function parseLrc(lrcContent: string): NormalizedLyricLine[] {
  if (!lrcContent || typeof lrcContent !== 'string') {
    return []
  }

  const lines = lrcContent.split(/\r?\n/)
  const parsedLines: Array<{ startMs: number; text: string }> = []

  // Regex matching [mm:ss.xx] or [mm:ss.xxx] or [mm:ss:xx]
  const timestampRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{2,3}))?\]/g
  // Metadata tags like [ar:Artist], [ti:Title], [al:Album], [length:03:45]
  const metaTagRegex = /^\[(ti|ar|al|au|by|offset|length|re|ve):/i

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
    if (metaTagRegex.test(rawLine)) {
      continue
    }

    // Collect all timestamps in the line (handles multiple timestamps per line)
    const timestamps: number[] = []
    let match: RegExpExecArray | null
    timestampRegex.lastIndex = 0

    while ((match = timestampRegex.exec(rawLine)) !== null) {
      const minutes = parseInt(match[1], 10)
      const seconds = parseInt(match[2], 10)
      let ms = 0
      if (match[3]) {
        const rawMs = match[3]
        ms = rawMs.length === 2 ? parseInt(rawMs, 10) * 10 : parseInt(rawMs, 10)
      }
      const totalMs = minutes * 60 * 1000 + seconds * 1000 + ms + globalOffsetMs
      if (!isNaN(totalMs) && totalMs >= 0) {
        timestamps.push(totalMs)
      }
    }

    // Strip timestamps to extract lyric text
    const text = rawLine.replace(timestampRegex, '').trim()

    if (timestamps.length > 0) {
      for (const time of timestamps) {
        parsedLines.push({
          startMs: time,
          text: text,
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
  const deduped: Array<{ startMs: number; text: string }> = []
  for (const item of parsedLines) {
    const last = deduped[deduped.length - 1]
    if (!last || last.startMs !== item.startMs || last.text !== item.text) {
      deduped.push(item)
    }
  }

  // Generate normalized lines with ID and calculated endMs
  const result: NormalizedLyricLine[] = []
  for (let idx = 0; idx < deduped.length; idx++) {
    const current = deduped[idx]
    const next = deduped[idx + 1]
    
    // endMs is next line's startMs, or +4000ms if final line
    const endMs = next ? next.startMs : current.startMs + 4000

    result.push({
      id: `line-${idx}-${current.startMs}`,
      startMs: current.startMs,
      endMs,
      text: current.text,
    })
  }

  return result
}
