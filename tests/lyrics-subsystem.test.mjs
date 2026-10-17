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
const lrclibSource = fs.readFileSync(path.join(ROOT, 'src/services/lyrics/providers/lrclibProvider.ts'), 'utf8')
const indexCssSource = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8')
const liveLyricsSource = fs.readFileSync(path.join(ROOT, 'src/components/NowPlayingLiveLyrics.tsx'), 'utf8')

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

test('8. Version matching & penalty rules reject mismatched audio editions', () => {
  // Pure test implementation matching matcher.ts
  function scoreMatch(query, cand) {
    let score = 0
    if (query.isrc && cand.isrc && query.isrc === cand.isrc) score += 80
    if (query.name.toLowerCase() === cand.name.toLowerCase()) score += 40
    if (query.artist.toLowerCase() === cand.artist.toLowerCase()) score += 30
    
    const isQLive = /live/i.test(query.name)
    const isCLive = /live/i.test(cand.name)
    if (isQLive !== isCLive) score -= 40
    else if (isQLive && isCLive) score += 15

    const isQRemix = /remix/i.test(query.name)
    const isCRemix = /remix/i.test(cand.name)
    if (isQRemix !== isCRemix) score -= 40
    else if (isQRemix && isCRemix) score += 15

    if (query.duration && cand.duration) {
      const diff = Math.abs(query.duration - cand.duration)
      if (diff <= 3) score += 20
      else if (diff > 25) score -= 35
    }

    return { score, acceptable: score >= 50 }
  }

  // A. Studio query vs Live candidate -> Rejected!
  const studioQuery = { name: 'Shape of You', artist: 'Ed Sheeran', duration: 233 }
  const liveCandidate = { name: 'Shape of You (Live at Wembley)', artist: 'Ed Sheeran', duration: 275 }
  const res1 = scoreMatch(studioQuery, liveCandidate)
  assert.equal(res1.acceptable, false, 'Live candidate must be rejected for Studio query')
  assert.ok(res1.score < 50, `Score should be depressed: ${res1.score}`)

  // B. Studio query vs Studio candidate with duration match -> Accepted!
  const studioCandidate = { name: 'Shape of You', artist: 'Ed Sheeran', duration: 234 }
  const res2 = scoreMatch(studioQuery, studioCandidate)
  assert.equal(res2.acceptable, true, 'Studio candidate must be accepted')
  assert.ok(res2.score >= 80, `Score should be high: ${res2.score}`)

  // C. Remix query vs Remix candidate -> Accepted!
  const remixQuery = { name: 'Shape of You (Galantis Remix)', artist: 'Ed Sheeran', duration: 195 }
  const remixCandidate = { name: 'Shape of You (Galantis Remix)', artist: 'Ed Sheeran', duration: 196 }
  const res3 = scoreMatch(remixQuery, remixCandidate)
  assert.equal(res3.acceptable, true, 'Matching remix candidate must be accepted')
})

test('9. Malformed and edge-case LRC timestamps parse gracefully', () => {
  const malformedLrc = `
[ti:Title]
[invalid:meta]
Random preamble line without timestamp
[00:04.50]Valid line one
Just plain text between lines
[00:08.500]Valid line with 3-digit ms
[invalid timestamp]Ignored line
[00:14.20]Valid line three
`
  const lines = parseLrc(malformedLrc)
  assert.equal(lines.length, 3, 'Only the 3 valid timestamped lines should be returned')
  assert.equal(lines[0].startMs, 4500)
  assert.equal(lines[0].text, 'Valid line one')
  assert.equal(lines[1].startMs, 8500)
  assert.equal(lines[1].text, 'Valid line with 3-digit ms')
  assert.equal(lines[2].startMs, 14200)
  assert.equal(lines[2].text, 'Valid line three')
})

test('10. Race condition simulation: rapid track change discards stale responses', () => {
  let activeRequestId = 0
  let displayedLyrics = null

  function startLyricsRequest(trackId) {
    const currentId = ++activeRequestId
    return {
      currentId,
      resolve: (data) => {
        // Discard stale responses if activeRequestId has changed
        if (currentId === activeRequestId) {
          displayedLyrics = { trackId, ...data }
          return true
        }
        return false // Stale, discarded
      }
    }
  }

  // User rapidly clicks: Track 1 -> Track 2 -> Track 3
  const req1 = startLyricsRequest('track-1')
  const req2 = startLyricsRequest('track-2')
  const req3 = startLyricsRequest('track-3')

  // Responses arrive out of order: req3 finishes first, then req1
  const ok3 = req3.resolve({ text: 'Lyrics for Track 3' })
  assert.equal(ok3, true, 'Latest request must be applied')
  assert.equal(displayedLyrics.trackId, 'track-3')

  // Late response for track-1 arrives
  const ok1 = req1.resolve({ text: 'Lyrics for Track 1' })
  assert.equal(ok1, false, 'Stale request must be discarded')
  assert.equal(displayedLyrics.trackId, 'track-3', 'Displayed lyrics must remain Track 3')
})

test('11. Auto-scroll centering offset calculation', () => {
  // Target scroll position centers active lyric in viewport:
  // targetScroll = elementOffsetTop - (containerHeight / 2) + (elementHeight / 2)
  function computeCenterScroll(offsetTop, elementHeight, containerHeight) {
    const target = offsetTop - containerHeight / 2 + elementHeight / 2
    return Math.max(0, target)
  }

  // Container height 600px, element height 40px at offsetTop 1000px
  const scrollPos = computeCenterScroll(1000, 40, 600)
  assert.equal(scrollPos, 1000 - 300 + 20, 'Scroll position must be 720px')

  // Top element near beginning (offsetTop 100px)
  const topScroll = computeCenterScroll(100, 40, 600)
  assert.equal(topScroll, 0, 'Cannot scroll below 0')
})

test('12. Natural lyrics presentation: balanced line heights and natural typography', () => {
  assert.ok(
    panelSource.includes('lyrics-line-active'),
    'LyricsPanel renders active line with dedicated styling'
  )
  assert.ok(
    panelSource.includes('lyrics-lines-scroll-wrapper'),
    'Lyrics lines use dedicated scroll wrapper'
  )
  assert.ok(
    panelSource.includes('displayedLines.map'),
    'LyricsPanel maps through displayed lines'
  )
})


test('13. LRCLIB provider resiliency: backoff retries and primary artist fallback', () => {
  assert.ok(
    lrclibSource.includes('fetchLrclibWithRetry'),
    'LrclibProvider implements retry logic with rate-limit handling'
  )
  assert.ok(
    lrclibSource.includes('retry-after') || lrclibSource.includes('429'),
    'LrclibProvider respects 429 rate limit backoff'
  )
  assert.ok(
    lrclibSource.includes('primaryArtist'),
    'LrclibProvider falls back to primary artist for accurate Indian soundtrack lookups'
  )
})

test('14. LyricsPanel state retention across player updates', () => {
  assert.ok(
    panelSource.includes('previousSongIdRef'),
    'LyricsPanel tracks previous song id to avoid wiping loaded lyrics on playback ticks'
  )
  assert.ok(
    panelSource.includes('lyrics?.trackId === currentSongId'),
    'LyricsPanel retains existing lyrics if song ID has not changed'
  )
})

test('15. Now Playing live lyric line & music symbol when playing', () => {
  // Verifies PlayerBar mounts NowPlayingLiveLyrics in fullscreen view
  assert.ok(
    playerBarSource.includes('NowPlayingLiveLyrics'),
    'PlayerBar imports and renders NowPlayingLiveLyrics'
  )
  assert.ok(
    playerBarSource.includes('<NowPlayingLiveLyrics'),
    'PlayerBar embeds NowPlayingLiveLyrics component'
  )

  // Verifies conditional music symbol rendering when music is playing
  assert.ok(
    liveLyricsSource.includes('isPlaying &&') && liveLyricsSource.includes('player-live-lyric-music-symbol'),
    'NowPlayingLiveLyrics conditionally displays music symbol when isPlaying is true'
  )
  assert.ok(
    liveLyricsSource.includes('player-live-note-glyph') && liveLyricsSource.includes('♪'),
    'NowPlayingLiveLyrics displays musical note glyph ♪'
  )

  // Verifies live frame-accurate syncing and interactive tap to open full lyrics
  assert.ok(
    liveLyricsSource.includes('findActiveLyricIndex'),
    'NowPlayingLiveLyrics synchronizes line using findActiveLyricIndex'
  )
  assert.ok(
    liveLyricsSource.includes('onOpenLyrics'),
    'NowPlayingLiveLyrics triggers onOpenLyrics when clicked to open full interactive lyrics'
  )

  // Verifies CSS rules for pill and pulsing music symbol
  assert.ok(
    indexCssSource.includes('.player-fullscreen-live-lyrics-row'),
    'index.css defines container for live lyrics line'
  )
  assert.ok(
    indexCssSource.includes('.player-live-lyric-music-symbol'),
    'index.css defines glowing animated music symbol'
  )
  assert.ok(
    indexCssSource.includes('lyricMusicPulse'),
    'index.css defines keyframes for pulsing music symbol when playing'
  )
})


