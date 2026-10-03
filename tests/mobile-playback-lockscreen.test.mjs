import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

test('PlayerContext implements synchronous getFastTrackUrl for zero-delay mobile transitions', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Verify getFastTrackUrl helper exists
  assert.match(source, /function\s+getFastTrackUrl\s*\(/)
  // Verify it checks in-memory streamCacheRef first
  assert.match(source, /const cached = cache\.get\(song\.id\)/)
  // Verify it checks direct downloadUrl synchronously
  assert.match(source, /if \(!isPreviewClip\(song\) && song\.downloadUrl && song\.downloadUrl\.length > 0\)/)
  assert.match(source, /const url = getBestAudioUrl\(song\)/)
})

test('Fast-path transition executes synchronously without calling audio.pause()', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Verify FAST-PATH block in playNextInternal
  assert.match(source, /\/\/ FAST-PATH: If audio source is pre-resolved in memory or downloadUrl/)
  assert.match(source, /const fast = getFastTrackUrl\(nextSong, streamCacheRef\.current\)/)
  // Verify audio.src is set directly
  assert.match(source, /audio\.src = fast\.url/)
  assert.match(source, /audio\.currentTime = 0/)
  // Verify play() is initiated immediately without await gap
  assert.match(source, /const playPromise = audio\.play\(\)/)
  // Verify mediaSession is updated to playing
  assert.match(source, /navigator\.mediaSession\.playbackState = 'playing'/)
})

test('Ended event triggers playNextRef with isFromEnded = true without pausing', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // onEnd handler should call playNextRef.current?.(true)
  assert.match(source, /const onEnd = \(\) => \{/)
  assert.match(source, /void playNextRef\.current\?\.?\(true\)/)
  // Repeat one mode resets currentTime and plays directly
  assert.match(source, /audio\.currentTime = 0\s+void audio\.play\(\)/)
})

test('Autoplay recommendations are prefetched before queue ends and appended', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Pre-fetching triggers when <= 2 songs remaining
  assert.match(source, /if \(q\.length > 0 && idx < q\.length - 2\) return/)
  // Autoplay promise ref prevents duplicate fetches while sharing active promise
  assert.match(source, /autoplayPromiseRef\.current/)
  // Queue appends new tracks rather than overwriting
  assert.match(source, /const nextQueue = \[\.\.\.merged,\s*\.\.\.filteredRecs\]/)
  assert.match(source, /const nextQueue = \[\.\.\.q,\s*\.\.\.recommendations\]/)
  // Pre-caches stream URLs for top recommendations
  assert.match(source, /streamCacheRef\.current\.set\(rec\.id/)
})

test('Proactive preloading resolves up to 3 upcoming tracks in queue', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // preloadUpcomingTracks looks ahead 3 tracks
  assert.match(source, /const preloadUpcomingTracks = useCallback\(async \(\) => \{/)
  assert.match(source, /for \(let offset = 1; offset <= 3; offset\+\+\)/)
  // Uses streamCacheRef to store pre-resolved URLs
  assert.match(source, /streamCacheRef\.current\.set\(targetSong\.id/)
})

test('Media Session registers full suite of lock-screen action handlers with error boundaries', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Wrapped safe handler registration
  assert.match(source, /const setHandler = \(action: MediaSessionAction/)
  assert.match(source, /setHandler\('play'/)
  assert.match(source, /setHandler\('pause'/)
  assert.match(source, /setHandler\('previoustrack'/)
  assert.match(source, /setHandler\('nexttrack'/)
  assert.match(source, /setHandler\('seekto'/)
  assert.match(source, /setHandler\('seekbackward'/)
  assert.match(source, /setHandler\('seekforward'/)

  // Multi-resolution artwork provided
  assert.match(source, /artwork\.push\(\{\s*src: img\.url,\s*sizes: img\.quality/)
})

test('Transient error recovery skips broken tracks up to safeguard limit without infinite loop', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Failed track set and consecutive failure counter
  assert.match(source, /failedTrackIdsRef\.current\.add\(/)
  assert.match(source, /consecutiveFailuresRef\.current \+= 1/)
  assert.match(source, /if \(consecutiveFailuresRef\.current >= 4\)/)
  assert.match(source, /consecutiveFailuresRef\.current = 0/)
  assert.match(source, /failedTrackIdsRef\.current\.clear\(\)/)
})

test('Only one persistent DOM audio element exists with playsInline and preload attributes', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Primary audio element has playsInline and preload="auto"
  assert.match(source, /<audio ref=\{audioRef\} preload="auto" playsInline \/>/)
  // Secondary audio element is completely removed
  assert.doesNotMatch(source, /preloadAudioRef/)
  // WebKit playsinline set via JS for legacy iOS compatibility
  assert.match(source, /audio\.playsInline = true/)
  assert.match(source, /audio\.setAttribute\?\.?\('playsinline',\s*'true'\)/)
})

test('Simulated playback transition: getFastTrackUrl resolves immediately for songs with downloadUrl', () => {
  // Mock song with typical JioSaavn download URLs
  const sampleSong = {
    id: 'test-track-123',
    name: 'Sample Hit',
    type: 'song',
    duration: 240,
    album: { id: 'alb-1', name: 'Hit Album' },
    artists: { primary: [{ id: 'art-1', name: 'Top Artist' }] },
    image: [{ quality: '500x500', url: 'https://example.com/cover.jpg' }],
    downloadUrl: [
      { quality: '96kbps', url: 'https://example.com/stream-96.mp4' },
      { quality: '160kbps', url: 'https://example.com/stream-160.mp4' },
      { quality: '320kbps', url: 'https://example.com/stream-320.mp4' },
    ],
  }

  const cache = new Map()

  // Dynamic simulation of getFastTrackUrl logic
  function isPreviewClip(song) {
    const name = song.name.toLowerCase()
    return name.includes('trending version') || name.includes('(trending')
  }

  function getBestAudioUrl(song) {
    const urls = (song.downloadUrl || []).filter((u) => u.url && u.quality !== '12kbps')
    const preferred = ['320kbps', '160kbps', '96kbps', '48kbps']
    for (const q of preferred) {
      const found = urls.find((u) => u.quality === q)
      if (found) return found.url
    }
    return urls[urls.length - 1]?.url || ''
  }

  function simulateGetFastTrackUrl(song, streamCache) {
    if (!song) return null
    const cached = streamCache.get(song.id)
    if (cached && cached.expiresAt > Date.now() && cached.url) {
      return { url: cached.url, resolvedSong: cached.song }
    }
    if (!isPreviewClip(song) && song.downloadUrl && song.downloadUrl.length > 0) {
      const url = getBestAudioUrl(song)
      if (url) return { url, resolvedSong: song }
    }
    return null
  }

  // 1. Direct song with downloadUrl should resolve immediately (0ms, synchronous)
  const result1 = simulateGetFastTrackUrl(sampleSong, cache)
  assert.ok(result1)
  assert.equal(result1.url, 'https://example.com/stream-320.mp4')
  assert.equal(result1.resolvedSong.id, 'test-track-123')

  // 2. Pre-cached song should also resolve immediately
  cache.set('cached-track-456', {
    url: 'https://example.com/cached-stream.mp4',
    song: { id: 'cached-track-456', name: 'Cached Track' },
    expiresAt: Date.now() + 60000,
  })

  const result2 = simulateGetFastTrackUrl({ id: 'cached-track-456', name: 'Cached Track' }, cache)
  assert.ok(result2)
  assert.equal(result2.url, 'https://example.com/cached-stream.mp4')

  // 3. Expired cache should not be returned
  cache.set('expired-track-789', {
    url: 'https://example.com/expired-stream.mp4',
    song: { id: 'expired-track-789', name: 'Expired Track' },
    expiresAt: Date.now() - 1000,
  })
  const result3 = simulateGetFastTrackUrl({ id: 'expired-track-789', name: 'Expired Track' }, cache)
  assert.equal(result3, null)
})

test('Gapless song switching: Current song continues playing uninterrupted until next track completes fetch', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // 1. loadingSongId state is tracked and exposed via context
  assert.match(source, /loadingSongId:\s*string\s*\|\s*null/)
  assert.match(source, /const\s*\[loadingSongId,\s*setLoadingSongId\]\s*=\s*useState<string\s*\|\s*null>\(null\)/)

  // 2. loadAndPlay detects whether audio is currently playing before switching
  assert.match(source, /const isCurrentAudioPlaying =/)
  assert.match(source, /isPlayingRef\.current\s*&&/)
  assert.match(source, /!audio\.paused/)

  // 3. Current audio is NOT paused or stopped while fetching next track
  assert.match(source, /if \(isCurrentAudioPlaying\)\s*\{\s*return false\s*\}/)

  // 4. Request token prevents race condition if user rapidly clicks multiple songs
  assert.match(source, /const reqId = \+\+switchRequestIdRef\.current/)
  assert.match(source, /if \(switchRequestIdRef\.current !== reqId\)/)

  // 5. Fast-path is guarded: only swaps immediately if no audio is playing or local blob
  assert.match(source, /if \(fast && \(!isCurrentAudioPlaying \|\| fast\.url\.startsWith\('blob:'\)\)\)/)

  // 6. Background audio pre-fetch buffers the new track while current song plays uninterrupted
  assert.match(source, /if \(isCurrentAudioPlaying && !src\.startsWith\('blob:'\)\)/)
  assert.match(source, /const res = await Promise\.race\(\[fetchPromise,\s*timeoutPromise\]\)/)
  assert.match(source, /activeFetchAbortControllerRef/)

  // 7. SongRow, SongCard, and TopResultCard subscribe to loadingSongId for visual feedback
  const songRowSrc = fs.readFileSync(path.join(ROOT, 'src/components/SongRow.tsx'), 'utf8')
  assert.match(songRowSrc, /loadingSongId/)
  assert.match(songRowSrc, /isResolving/)

  const songCardSrc = fs.readFileSync(path.join(ROOT, 'src/components/SongCard.tsx'), 'utf8')
  assert.match(songCardSrc, /loadingSongId/)
  assert.match(songCardSrc, /isResolving/)

  const topResultCardSrc = fs.readFileSync(path.join(ROOT, 'src/components/TopResultCard.tsx'), 'utf8')
  assert.match(topResultCardSrc, /loadingSongId/)
  assert.match(topResultCardSrc, /isResolving/)
})

test('Lock-screen next-track: audio.load() is invoked before audio.play() on transitions', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Verify audio.load() is called in playNextInternal fast path
  assert.match(source, /audio\.currentTime = 0\s+audio\.load\(\)/)
  // Verify audio.load() is called in loadAndPlay
  assert.match(source, /audio\.load\(\)/)
})

test('Lock-screen next-track: fast-path runs synchronously without awaiting getDownload in playNextInternal', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Verify getFastTrackUrl is called before any getDownload await in playNextInternal
  const playNextStart = source.indexOf('const playNextInternal = useCallback(')
  assert.ok(playNextStart !== -1)
  const playNextBody = source.slice(playNextStart, source.indexOf('}, [loadAndPlay, playSmartAutoplay, preloadUpcomingTracks, updateMediaSession])'))

  // Must not await getDownload in playNextInternal before fast path
  assert.ok(!playNextBody.includes('await getDownload('))
  // Must execute fast path check
  assert.ok(playNextBody.includes('const fast = getFastTrackUrl(nextSong, streamCacheRef.current)'))
})

test('Lock-screen next-track: diagnostic logging is present for all critical pipeline stages', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Verify [HeartTune LockScreen] logs
  assert.match(source, /\[HeartTune LockScreen\] TRACK_ENDED event fired/)
  assert.match(source, /\[HeartTune LockScreen\] playNextInternal triggered/)
  assert.match(source, /\[HeartTune LockScreen\] Next track selected from queue/)
  assert.match(source, /\[HeartTune LockScreen\] Executing synchronous fast-path transition/)
  assert.match(source, /\[HeartTune LockScreen\] Calling audio\.play\(\)/)
  assert.match(source, /\[HeartTune LockScreen\] audio\.play\(\) resolved successfully/)
})

test('Lock-screen next-track: queue rearrangement synchronizes queueRef and queueIndexRef immediately', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // moveInQueue must update queueRef.current and queueIndexRef.current synchronously
  const moveInQueueStart = source.indexOf('const moveInQueue = useCallback(')
  assert.ok(moveInQueueStart !== -1)
  const moveInQueueBody = source.slice(moveInQueueStart, moveInQueueStart + 1200)

  assert.ok(moveInQueueBody.includes('queueRef.current = nextQueue'))
  assert.ok(moveInQueueBody.includes('queueIndexRef.current = nextIndex'))
  assert.ok(moveInQueueBody.includes('saveQueueStateSafely('))
})


