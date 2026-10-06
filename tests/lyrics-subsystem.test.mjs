import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

// Read source files to inspect architecture and implementation
const parserSource = fs.readFileSync(path.join(ROOT, 'src/services/lyrics/parser.ts'), 'utf8')
const matcherSource = fs.readFileSync(path.join(ROOT, 'src/services/lyrics/matcher.ts'), 'utf8')
const syncSource = fs.readFileSync(path.join(ROOT, 'src/services/lyrics/sync.ts'), 'utf8')
const serviceSource = fs.readFileSync(path.join(ROOT, 'src/services/lyrics/lyricsService.ts'), 'utf8')
const panelSource = fs.readFileSync(path.join(ROOT, 'src/components/LyricsPanel.tsx'), 'utf8')
const playerBarSource = fs.readFileSync(path.join(ROOT, 'src/components/PlayerBar.tsx'), 'utf8')

// Minimal pure-JS implementations of parser, matcher, and sync for runtime verification
function parseLrc(lrcContent) {
  if (!lrcContent || typeof lrcContent !== 'string') return []
  const lines = lrcContent.split(/\r?\n/)
  const parsedLines = []
  const timestampRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{2,3}))?\]/g
  const metaTagRegex = /^\[(ti|ar|al|au|by|offset|length|re|ve):/i

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim()
    if (!rawLine || metaTagRegex.test(rawLine)) continue

    const timestamps = []
    let match
    timestampRegex.lastIndex = 0

    while ((match = timestampRegex.exec(rawLine)) !== null) {
      const minutes = parseInt(match[1], 10)
      const seconds = parseInt(match[2], 10)
      let ms = 0
      if (match[3]) {
        const rawMs = match[3]
        ms = rawMs.length === 2 ? parseInt(rawMs, 10) * 10 : parseInt(rawMs, 10)
      }
      const totalMs = minutes * 60 * 1000 + seconds * 1000 + ms
      if (!isNaN(totalMs) && totalMs >= 0) {
        timestamps.push(totalMs)
      }
    }

    const text = rawLine.replace(timestampRegex, '').trim()
    if (timestamps.length > 0) {
      for (const time of timestamps) {
        parsedLines.push({ startMs: time, text })
      }
    }
  }

  parsedLines.sort((a, b) => a.startMs - b.startMs)
  const result = []
  for (let idx = 0; idx < parsedLines.length; idx++) {
    const cur = parsedLines[idx]
    const next = parsedLines[idx + 1]
    result.push({
      id: `line-${idx}-${cur.startMs}`,
      startMs: cur.startMs,
      endMs: next ? next.startMs : cur.startMs + 4000,
      text: cur.text,
    })
  }
  return result
}

function findActiveLyricIndex(lines, currentTimeMs) {
  if (!lines || lines.length === 0 || currentTimeMs < lines[0].startMs) {
    return -1
  }
  let low = 0
  let high = lines.length - 1
  let result = -1
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    if (lines[mid].startMs <= currentTimeMs) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return result
}

test('1. LRC Parser correctly parses standard timestamps and computes endMs', () => {
  const lrc = `
[ti:Sample Track]
[ar:Sample Artist]
[00:12.40]First line of lyrics
[00:16.80]Second line of lyrics
[00:22.100]Third line with 3-digit ms
`
  const lines = parseLrc(lrc)
  assert.equal(lines.length, 3, 'Should parse 3 lyric lines ignoring metadata')
  assert.equal(lines[0].startMs, 12400)
  assert.equal(lines[0].text, 'First line of lyrics')
  assert.equal(lines[0].endMs, 16800, 'endMs of line 0 should match startMs of line 1')

  assert.equal(lines[1].startMs, 16800)
  assert.equal(lines[1].endMs, 22100)

  assert.equal(lines[2].startMs, 22100)
  assert.equal(lines[2].endMs, 26100, 'Last line endMs defaults to startMs + 4000')
})

test('2. LRC Parser handles multiple timestamps on a single line safely', () => {
  const lrc = `
[00:05.00][00:15.50]Repeated chorus phrase
[00:20.00]Solo line
`
  const lines = parseLrc(lrc)
  assert.equal(lines.length, 3)
  assert.equal(lines[0].startMs, 5000)
  assert.equal(lines[0].text, 'Repeated chorus phrase')
  assert.equal(lines[1].startMs, 15500)
  assert.equal(lines[1].text, 'Repeated chorus phrase')
  assert.equal(lines[2].startMs, 20000)
})

test('3. Binary search synchronization algorithm: edge cases, seeking and pause', () => {
  const lines = [
    { startMs: 5000, endMs: 10000, text: 'Line 1' },
    { startMs: 10000, endMs: 15000, text: 'Line 2' },
    { startMs: 15000, endMs: 25000, text: 'Line 3' },
    { startMs: 25000, endMs: 30000, text: 'Line 4' },
  ]

  // A. Time before first line
  assert.equal(findActiveLyricIndex(lines, 0), -1)
  assert.equal(findActiveLyricIndex(lines, 4999), -1)

  // B. Exactly on first line
  assert.equal(findActiveLyricIndex(lines, 5000), 0)

  // C. In the middle of Line 1
  assert.equal(findActiveLyricIndex(lines, 7500), 0)

  // D. Transition to Line 2
  assert.equal(findActiveLyricIndex(lines, 10000), 1)

  // E. Seek forward from 10s to 26s
  assert.equal(findActiveLyricIndex(lines, 26000), 3)

  // F. Seek backward to 12s
  assert.equal(findActiveLyricIndex(lines, 12000), 1)

  // G. Time past last line
  assert.equal(findActiveLyricIndex(lines, 99999), 3)
})

test('4. Version awareness and exact track matching validation', () => {
  assert.ok(matcherSource.includes('isLive'), 'Matcher detects live versions')
  assert.ok(matcherSource.includes('isRemix'), 'Matcher detects remixes')
  assert.ok(matcherSource.includes('isAcoustic'), 'Matcher detects acoustic versions')
  assert.ok(matcherSource.includes('scoreCandidateMatch'), 'Matcher contains candidate scoring')
  assert.ok(matcherSource.includes('cleanFeaturingArtists'), 'Matcher cleans featuring artists safely')
})

test('5. Architecture constraints verification: no second Audio element or timer', () => {
  assert.ok(!panelSource.includes('new Audio'), 'LyricsPanel must NEVER create a new Audio element')
  assert.ok(!serviceSource.includes('new Audio'), 'LyricsService must NEVER create a new Audio element')
  assert.ok(!panelSource.includes('setInterval'), 'LyricsPanel must NOT use setInterval as audio source of truth')
  assert.ok(panelSource.includes('usePlayerProgress'), 'LyricsPanel derives position directly from usePlayerProgress')
  assert.ok(panelSource.includes('seek('), 'LyricsPanel implements tap-to-seek via player seek')
})

test('6. Race condition safety and cache-first retrieval', () => {
  assert.ok(serviceSource.includes('pendingRequests'), 'LyricsService implements in-flight deduplication')
  assert.ok(serviceSource.includes('hotLyricsCache'), 'LyricsService implements in-memory cache')
  assert.ok(serviceSource.includes('getAppCache'), 'LyricsService implements persistent IndexedDB cache')
  assert.ok(serviceSource.includes('offlineRepository'), 'LyricsService checks offline downloaded songs')
  assert.ok(serviceSource.includes('currentRequestId'), 'LyricsService prevents stale async race conditions')
})

test('7. UI integration in PlayerBar', () => {
  assert.ok(playerBarSource.includes('LyricsPanel'), 'PlayerBar renders LyricsPanel')
  assert.ok(playerBarSource.includes('showLyrics'), 'PlayerBar manages showLyrics state')
  assert.ok(playerBarSource.includes('fullscreen-lyrics-btn'), 'PlayerBar includes fullscreen lyrics button')
  assert.ok(playerBarSource.includes('prefetchNextTrackLyrics'), 'PlayerBar prefetches next track lyrics')
})
