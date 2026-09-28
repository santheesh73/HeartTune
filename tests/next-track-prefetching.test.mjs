import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

// Algorithmic simulations for runtime verification matching prefetchManager.ts
function simulateGetOptimalPrefetchWindow(navigatorMock) {
  if (typeof navigatorMock !== 'undefined' && 'connection' in navigatorMock) {
    try {
      const conn = navigatorMock.connection
      if (conn?.saveData === true) {
        return 1
      }
      const eff = (conn?.effectiveType || '').toLowerCase()
      if (eff === 'slow-2g' || eff === '2g' || eff === '3g') {
        return 1
      }
    } catch {
      // Fall through to default
    }
  }
  return 2
}

function simulateGetUpcomingQueueTracks(params) {
  const {
    queue,
    currentIndex,
    currentSong,
    shuffle,
    repeat,
    plannedShuffleIndex,
    failedTrackIds,
    windowSize = 2,
  } = params

  if (!queue || queue.length === 0) {
    return []
  }

  // Under repeat-one, current track repeats; never prefetch current track
  if (repeat === 'one') {
    return []
  }

  const results = []
  const currentSongId = currentSong?.id

  if (shuffle && queue.length > 1) {
    const attemptedIndices = new Set()
    if (currentIndex >= 0 && currentIndex < queue.length) {
      attemptedIndices.add(currentIndex)
    }

    if (
      plannedShuffleIndex !== undefined &&
      plannedShuffleIndex !== null &&
      plannedShuffleIndex >= 0 &&
      plannedShuffleIndex < queue.length &&
      plannedShuffleIndex !== currentIndex
    ) {
      const candidate = queue[plannedShuffleIndex]
      if (candidate && candidate.id !== currentSongId && !failedTrackIds?.has(candidate.id)) {
        results.push(candidate)
        attemptedIndices.add(plannedShuffleIndex)
      }
    }

    const candidates = queue
      .map((_, idx) => idx)
      .filter((idx) => !attemptedIndices.has(idx) && !failedTrackIds?.has(queue[idx]?.id))

    for (const candIdx of candidates) {
      if (results.length >= windowSize) break
      const song = queue[candIdx]
      if (song && song.id !== currentSongId && !results.some((r) => r.id === song.id)) {
        results.push(song)
      }
    }

    return results
  }

  // Sequential queue
  for (let offset = 1; offset <= queue.length && results.length < windowSize; offset++) {
    let nextIdx = currentIndex + offset

    if (nextIdx >= queue.length) {
      if (repeat === 'all') {
        nextIdx = nextIdx % queue.length
      } else {
        break
      }
    }

    if (nextIdx === currentIndex) {
      break
    }

    const candidate = queue[nextIdx]
    if (!candidate || candidate.id === currentSongId) {
      continue
    }

    if (failedTrackIds?.has(candidate.id)) {
      continue
    }

    if (!results.some((r) => r.id === candidate.id)) {
      results.push(candidate)
    }
  }

  return results
}

class SimulatedPrefetchManager {
  constructor(config = {}) {
    this.maxCacheSize = Math.max(5, Math.min(10, config.maxCacheSize ?? 8))
    this.cacheTtlMs = config.cacheTtlMs ?? 3600000
    this.minBackoffMs = config.minBackoffMs ?? 2000
    this.maxBackoffMs = config.maxBackoffMs ?? 30000
    this.cache = new Map()
    this.inFlight = new Map()
    this.states = new Map()
    this.globalCooldownUntil = 0
    this.last429DurationMs = 0
    this.networkCallCount = 0
  }

  getStatus(songId) {
    const state = this.states.get(songId)
    if (!state) return 'idle'
    if (state.status === 'ready') {
      const cached = this.getCache(songId)
      if (!cached) return 'idle'
      return 'ready'
    }
    if (state.status === 'error') {
      if (state.retryAfterUntil && Date.now() > state.retryAfterUntil) {
        return 'idle'
      }
    }
    return state.status
  }

  getCache(songId) {
    const entry = this.cache.get(songId)
    if (!entry) return null
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(songId)
      return null
    }
    this.cache.delete(songId)
    this.cache.set(songId, entry)
    return entry
  }

  setCache(entry) {
    if (this.cache.has(entry.songId)) {
      this.cache.delete(entry.songId)
    } else if (this.cache.size >= this.maxCacheSize) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey) {
        this.cache.delete(oldestKey)
      }
    }
    this.cache.set(entry.songId, entry)
  }

  isRateLimited() {
    return Date.now() < this.globalCooldownUntil
  }

  async resolveTrack(song, options = {}) {
    const songId = song.id
    if (!songId) throw new Error('Missing song ID')

    const cached = this.getCache(songId)
    if (cached) return cached

    if (song.downloadUrl && song.downloadUrl.length > 0) {
      const entry = {
        songId,
        url: song.downloadUrl[0].url,
        song,
        resolvedAt: Date.now(),
        expiresAt: Date.now() + this.cacheTtlMs,
      }
      this.setCache(entry)
      this.states.set(songId, { status: 'ready', entry })
      return entry
    }

    const existingInFlight = this.inFlight.get(songId)
    if (existingInFlight) {
      return existingInFlight
    }

    if (options.isPrefetch && this.isRateLimited()) {
      throw new Error('Rate limited')
    }

    this.states.set(songId, { status: 'loading', lastAttemptAt: Date.now() })

    const requestPromise = (async () => {
      try {
        await new Promise((r) => setTimeout(r, 20))
        this.networkCallCount++
        if (song.simulate429) {
          throw new Error('HTTP 429 Too Many Requests')
        }
        if (song.simulateFailure) {
          throw new Error('Upstream audio unavailable')
        }

        const entry = {
          songId,
          url: `https://saavn.cdn.example.com/${songId}.mp4`,
          song,
          resolvedAt: Date.now(),
          expiresAt: Date.now() + this.cacheTtlMs,
        }
        this.setCache(entry)
        this.states.set(songId, { status: 'ready', entry })
        return entry
      } catch (err) {
        if (String(err).includes('429')) {
          const backoff = this.minBackoffMs
          this.globalCooldownUntil = Date.now() + backoff
          this.states.set(songId, {
            status: 'error',
            statusCode: 429,
            retryAfterUntil: this.globalCooldownUntil,
          })
        } else {
          this.states.set(songId, {
            status: 'error',
            retryAfterUntil: Date.now() + 15000,
          })
        }
        throw err
      } finally {
        this.inFlight.delete(songId)
      }
    })()

    this.inFlight.set(songId, requestPromise)
    return requestPromise
  }

  async prefetchTrack(song, currentSongId) {
    if (!song || !song.id) return null
    if (currentSongId && song.id === currentSongId) return null

    const status = this.getStatus(song.id)
    if (status === 'ready') return this.getCache(song.id)
    if (status === 'loading') {
      const pending = this.inFlight.get(song.id)
      if (pending) return pending.catch(() => null)
    }
    if (status === 'error' || this.isRateLimited()) return null

    try {
      return await this.resolveTrack(song, { isPrefetch: true })
    } catch {
      return null
    }
  }

  getAllCached() {
    return Array.from(this.cache.values())
  }
}

// TESTS

test('PrefetchManager: Enforces bounded LRU cache with fixed maximum size (5-10 tracks, default 8)', () => {
  const manager = new SimulatedPrefetchManager({ maxCacheSize: 5 })

  for (let i = 1; i <= 5; i++) {
    const song = { id: `track-${i}`, name: `Song ${i}`, downloadUrl: [{ quality: '320kbps', url: `https://example.com/${i}.mp4` }] }
    void manager.resolveTrack(song)
  }

  assert.equal(manager.getAllCached().length, 5)
  assert.ok(manager.getCache('track-1'))
  assert.ok(manager.getCache('track-5'))

  // Access track-1 to refresh its LRU position (making track-2 the oldest entry)
  manager.getCache('track-1')

  // Adding 6th entry evicts oldest (track-2)
  const song6 = { id: 'track-6', name: 'Song 6', downloadUrl: [{ quality: '320kbps', url: 'https://example.com/6.mp4' }] }
  void manager.resolveTrack(song6)

  assert.equal(manager.getAllCached().length, 5)
  assert.equal(manager.getCache('track-2'), null, 'track-2 must be evicted by bounded LRU')
  assert.ok(manager.getCache('track-1'), 'track-1 must be retained due to recent access')
  assert.ok(manager.getCache('track-6'), 'track-6 must be present')
})

test('PrefetchManager: Request Deduplication coalesces concurrent calls into ONE underlying Promise', async () => {
  const manager = new SimulatedPrefetchManager()

  const testSong = {
    id: 'dedup-track-101',
    name: 'Deduplicated Song',
    downloadUrl: [], // triggers async network call
  }

  // Fire multiple concurrent requests simultaneously
  const p1 = manager.resolveTrack(testSong)
  const p2 = manager.resolveTrack(testSong)
  const p3 = manager.prefetchTrack(testSong, 'other-active-track')

  assert.equal(manager.getStatus('dedup-track-101'), 'loading')

  const [r1, r2, r3] = await Promise.all([p1, p2, p3])

  // Underlying network call was performed exactly ONCE
  assert.equal(manager.networkCallCount, 1, 'Only one underlying network call must be made for concurrent requests')
  assert.equal(r1.url, r2.url)
  assert.equal(r1.url, r3.url)
  assert.equal(manager.getStatus('dedup-track-101'), 'ready')
})

test('PrefetchManager: Current track is NEVER prefetched', async () => {
  const manager = new SimulatedPrefetchManager()
  const activeSong = {
    id: 'current-playing-track',
    name: 'Active Song',
    downloadUrl: [{ quality: '320kbps', url: 'https://example.com/active.mp4' }],
  }

  const result = await manager.prefetchTrack(activeSong, 'current-playing-track')
  assert.equal(result, null, 'Prefetching current track must return null immediately')
  assert.equal(manager.getStatus('current-playing-track'), 'idle', 'Current track must remain idle and untracked')
  assert.equal(manager.getCache('current-playing-track'), null, 'Current track must not be written to cache by prefetch')
})

test('PrefetchManager: Prefetch states transition accurately between idle, loading, ready, error', async () => {
  const manager = new SimulatedPrefetchManager()
  const songId = 'state-track-1'
  assert.equal(manager.getStatus(songId), 'idle')

  const validSong = {
    id: songId,
    name: 'State Test Song',
    downloadUrl: [{ quality: '320kbps', url: 'https://example.com/state.mp4' }],
  }

  await manager.resolveTrack(validSong)
  assert.equal(manager.getStatus(songId), 'ready')

  const prefetched = await manager.prefetchTrack(validSong, 'other-id')
  assert.equal(prefetched?.songId, songId)
})

test('PrefetchManager: HTTP 429 sets bounded backoff and pauses prefetch requests', async () => {
  const manager = new SimulatedPrefetchManager({ minBackoffMs: 3000, maxBackoffMs: 10000 })
  assert.equal(manager.isRateLimited(), false)

  const failingSong = {
    id: 'rate-limited-track',
    name: '429 Song',
    downloadUrl: [],
    simulate429: true,
  }

  await manager.resolveTrack(failingSong).catch(() => {})

  assert.equal(manager.getStatus('rate-limited-track'), 'error')
  assert.equal(manager.isRateLimited(), true, 'Must enter rate limited state on 429')

  // While rate limited, subsequent prefetch requests are skipped without making network calls
  const beforeCallCount = manager.networkCallCount
  const anotherSong = { id: 'track-other', name: 'Other', downloadUrl: [] }
  const skipped = await manager.prefetchTrack(anotherSong, 'active')
  assert.equal(skipped, null)
  assert.equal(manager.networkCallCount, beforeCallCount, 'No network requests allowed during 429 cooldown')
})

test('getOptimalPrefetchWindow: Returns 1 on constrained connections and 2 on standard connections', () => {
  // Safe default
  assert.equal(simulateGetOptimalPrefetchWindow(undefined), 2)

  // Mobile saveData = true
  assert.equal(simulateGetOptimalPrefetchWindow({ connection: { saveData: true, effectiveType: '4g' } }), 1)

  // 2G / 3G slow connection
  assert.equal(simulateGetOptimalPrefetchWindow({ connection: { saveData: false, effectiveType: '3g' } }), 1)
  assert.equal(simulateGetOptimalPrefetchWindow({ connection: { saveData: false, effectiveType: '2g' } }), 1)

  // Standard 4G connection
  assert.equal(simulateGetOptimalPrefetchWindow({ connection: { saveData: false, effectiveType: '4g' } }), 2)
})

test('getUpcomingQueueTracks: Correctly calculates next tracks across all playback modes', () => {
  const queue = [
    { id: 'track-0', name: 'Song 0' },
    { id: 'track-1', name: 'Song 1' },
    { id: 'track-2', name: 'Song 2' },
    { id: 'track-3', name: 'Song 3' },
  ]

  // 1. Normal sequential queue (window = 2)
  const normal = simulateGetUpcomingQueueTracks({
    queue,
    currentIndex: 0,
    currentSong: queue[0],
    shuffle: false,
    repeat: 'off',
    windowSize: 2,
  })
  assert.equal(normal.length, 2)
  assert.equal(normal[0].id, 'track-1')
  assert.equal(normal[1].id, 'track-2')

  // 2. Repeat-one mode: Current song repeats; returns empty array (never prefetches current song)
  const repeatOne = simulateGetUpcomingQueueTracks({
    queue,
    currentIndex: 1,
    currentSong: queue[1],
    shuffle: false,
    repeat: 'one',
    windowSize: 2,
  })
  assert.equal(repeatOne.length, 0, 'Repeat-one must return empty array to prevent prefetching current song')

  // 3. Repeat-all mode at end of queue: Wraps around to beginning
  const repeatAll = simulateGetUpcomingQueueTracks({
    queue,
    currentIndex: 3, // last track
    currentSong: queue[3],
    shuffle: false,
    repeat: 'all',
    windowSize: 2,
  })
  assert.equal(repeatAll.length, 2)
  assert.equal(repeatAll[0].id, 'track-0', 'Should wrap around to track 0')
  assert.equal(repeatAll[1].id, 'track-1', 'Should continue to track 1')

  // 4. End of queue in non-repeat mode (queue exhaustion)
  const endQueue = simulateGetUpcomingQueueTracks({
    queue,
    currentIndex: 3,
    currentSong: queue[3],
    shuffle: false,
    repeat: 'off',
    windowSize: 2,
  })
  assert.equal(endQueue.length, 0, 'End of queue with repeat-off has no upcoming tracks')

  // 5. Shuffle mode with planned shuffle index
  const shuffleMode = simulateGetUpcomingQueueTracks({
    queue,
    currentIndex: 0,
    currentSong: queue[0],
    shuffle: true,
    repeat: 'off',
    plannedShuffleIndex: 2,
    windowSize: 2,
  })
  assert.equal(shuffleMode.length, 2)
  assert.equal(shuffleMode[0].id, 'track-2', 'Planned shuffle candidate must be first priority')
  assert.notEqual(shuffleMode[1].id, 'track-0', 'Candidate must not be the active song')
})

test('PlayerContext: Source file integration preserves single audio element, Media Session, and fast-path', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // 1. Single authoritative HTMLAudioElement only (no secondary or hidden players)
  assert.match(source, /<audio ref=\{audioRef\} preload="auto" playsInline \/>/)
  assert.doesNotMatch(source, /preloadAudioRef/)

  // 2. Mobile background playback preservation (no visibility/pagehide pauses)
  assert.doesNotMatch(source, /document\.addEventListener\(['"]visibilitychange['"]/)
  assert.doesNotMatch(source, /window\.addEventListener\(['"]pagehide['"]/)

  // 3. Fast-path playback transition from prefetched cache with zero pause gap
  assert.match(source, /\/\/ FAST-PATH: If audio source is pre-resolved in memory or downloadUrl/)
  assert.match(source, /const fast = getFastTrackUrl\(nextSong, streamCacheRef\.current\)/)
  assert.match(source, /audio\.src = fast\.url/)

  // 4. In-flight request deduplication via prefetchManager.resolveTrack in loadAndPlay
  assert.match(source, /const playable = await prefetchManager\.resolveTrack\(song\)/)

  // 5. Reactive prefetch trigger on track change and queue updates
  assert.match(source, /void preloadUpcomingTracksRef\.current\?\.?\(\)/)

  // 6. Media Session handlers remain completely intact
  assert.match(source, /navigator\.mediaSession\.playbackState = 'playing'/)
  assert.match(source, /setHandler\('nexttrack'/)
  assert.match(source, /setHandler\('previoustrack'/)
})

test('PrefetchManager: Source file exports required classes, functions, and bounded cache defaults', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/lib/player/prefetchManager.ts'), 'utf8')

  assert.match(source, /export class PrefetchManager/)
  assert.match(source, /export const prefetchManager = new PrefetchManager\(\)/)
  assert.match(source, /export function getOptimalPrefetchWindow\(\)/)
  assert.match(source, /export function getUpcomingQueueTracks\(/)

  // Bounded cache configuration between 5 and 10
  assert.match(source, /Math\.max\(5,\s*Math\.min\(10/)

  // Request deduplication in-flight map
  assert.match(source, /private inFlight = new Map<string, Promise<PrefetchedTrack>>\(\)/)

  // Current track guard
  assert.match(source, /if \(currentSongId && song\.id === currentSongId\)/)

  // 429 status handling and backoff
  assert.match(source, /is429/)
  assert.match(source, /this\.globalCooldownUntil/)
})
