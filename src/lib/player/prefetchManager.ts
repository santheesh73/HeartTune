import type { Song } from '../../types'
import { getBestAudioUrl, getPlayableAudioUrl, isPreviewClip } from '../../api/saavn'
import * as Sentry from '@sentry/nextjs'

export type PrefetchStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface PrefetchedTrack {
  songId: string
  url: string
  song: Song
  resolvedAt: number
  expiresAt: number
}

export interface PrefetchState {
  status: PrefetchStatus
  entry?: PrefetchedTrack
  error?: Error | string
  statusCode?: number
  retryAfterUntil?: number
  lastAttemptAt?: number
}

export type PrefetchEvent =
  | 'prefetch_started'
  | 'prefetch_success'
  | 'prefetch_cache_hit'
  | 'prefetch_failed'
  | 'prefetch_429'
  | 'prefetch_skipped'

export interface PrefetchManagerConfig {
  maxCacheSize?: number // default 8 (bounded between 5 and 10)
  cacheTtlMs?: number // default 1 hour
  minBackoffMs?: number // default 2000ms
  maxBackoffMs?: number // default 30000ms
}

const DEFAULT_MAX_CACHE_SIZE = 8
const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1000 // 1 hour
const DEFAULT_MIN_BACKOFF_MS = 2000
const DEFAULT_MAX_BACKOFF_MS = 30000

/**
 * Inspect network conditions safely (if navigator.connection is available).
 * Constrained networks (2G/3G or saveData) use a 1-track prefetch window.
 * Normal connections use a 2-track prefetch window.
 */
export function getOptimalPrefetchWindow(): number {
  if (typeof navigator !== 'undefined' && 'connection' in navigator) {
    try {
      const conn = (
        navigator as unknown as {
          connection?: {
            saveData?: boolean
            effectiveType?: string
          }
        }
      ).connection

      if (conn?.saveData === true) {
        return 1
      }

      const eff = (conn?.effectiveType || '').toLowerCase()
      if (eff === 'slow-2g' || eff === '2g' || eff === '3g') {
        return 1
      }
    } catch {
      // Fall through to default if navigator.connection access fails
    }
  }

  return 2
}

/**
 * Calculates upcoming tracks from the queue following HeartTune's playback rules:
 * - normal queue
 * - shuffle
 * - repeat-one (current track repeats, so no separate upcoming track is prefetched)
 * - repeat-all (wraps around to beginning)
 * - queue exhaustion / end-of-queue
 */
export function getUpcomingQueueTracks(params: {
  queue: Song[]
  currentIndex: number
  currentSong: Song | null
  shuffle: boolean
  repeat: 'off' | 'all' | 'one'
  plannedShuffleIndex?: number | null
  failedTrackIds?: Set<string>
  windowSize?: number
}): Song[] {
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

  // Under repeat-one, the current track repeats and is already loaded/playing.
  // Requirement 10: Current track must NEVER be prefetched.
  if (repeat === 'one') {
    return []
  }

  const results: Song[] = []
  const currentSongId = currentSong?.id

  if (shuffle && queue.length > 1) {
    const attemptedIndices = new Set<number>()
    if (currentIndex >= 0 && currentIndex < queue.length) {
      attemptedIndices.add(currentIndex)
    }

    // 1. If a planned shuffle index was pre-selected, prioritize it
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

    // 2. Collect additional shuffle candidates up to windowSize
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

  // Sequential queue (normal or repeat-all)
  for (let offset = 1; offset <= queue.length && results.length < windowSize; offset++) {
    let nextIdx = currentIndex + offset

    if (nextIdx >= queue.length) {
      if (repeat === 'all') {
        nextIdx = nextIdx % queue.length
      } else {
        break // Reached end of queue in non-repeat mode
      }
    }

    if (nextIdx === currentIndex) {
      break // Wrapped all the way around to current index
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

/**
 * Production-ready PrefetchManager for HeartTune next-track prefetching.
 * Enforces:
 * - In-flight request deduplication (shared Promise)
 * - Bounded LRU cache (5-10 tracks, default 8)
 * - State tracking (idle, loading, ready, error)
 * - 429 rate-limiting with bounded exponential backoff
 * - Never prefetches the active track
 * - Never interrupts current playback
 * - Observability logging with Sentry breadcrumbs
 */
export class PrefetchManager {
  private cache = new Map<string, PrefetchedTrack>()
  private inFlight = new Map<string, Promise<PrefetchedTrack>>()
  private states = new Map<string, PrefetchState>()

  private maxCacheSize: number
  private cacheTtlMs: number
  private minBackoffMs: number
  private maxBackoffMs: number

  private globalCooldownUntil = 0
  private last429DurationMs = 0

  constructor(config: PrefetchManagerConfig = {}) {
    this.maxCacheSize = Math.max(5, Math.min(10, config.maxCacheSize ?? DEFAULT_MAX_CACHE_SIZE))
    this.cacheTtlMs = config.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
    this.minBackoffMs = config.minBackoffMs ?? DEFAULT_MIN_BACKOFF_MS
    this.maxBackoffMs = config.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS
  }

  /**
   * Log observability events securely (never logging sensitive tokens or audio URLs).
   */
  private emitEvent(event: PrefetchEvent, payload: { songId: string; [key: string]: unknown }) {
    try {
      Sentry.addBreadcrumb({
        category: 'prefetch',
        message: event,
        level: event === 'prefetch_failed' || event === 'prefetch_429' ? 'warning' : 'info',
        data: {
          songId: payload.songId,
          reason: payload.reason,
          fromCache: payload.fromCache,
          retryAfterMs: payload.retryAfterMs,
        },
      })
    } catch {
      // Sentry error boundary
    }
  }

  /**
   * Get current prefetch status for a song.
   */
  getStatus(songId: string): PrefetchStatus {
    const state = this.states.get(songId)
    if (!state) return 'idle'

    if (state.status === 'ready') {
      const cached = this.getCache(songId)
      if (!cached) return 'idle'
      return 'ready'
    }

    if (state.status === 'error') {
      if (state.retryAfterUntil && Date.now() > state.retryAfterUntil) {
        return 'idle' // Cooldown has passed, can try again if requested
      }
    }

    return state.status
  }

  /**
   * Get prefetched entry from bounded cache if present and unexpired.
   * Accessing an entry updates its LRU position.
   */
  getCache(songId: string): PrefetchedTrack | null {
    const entry = this.cache.get(songId)
    if (!entry) return null

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(songId)
      const st = this.states.get(songId)
      if (st && st.status === 'ready') {
        this.states.delete(songId)
      }
      return null
    }

    // Refresh LRU order (delete and re-set)
    this.cache.delete(songId)
    this.cache.set(songId, entry)
    return entry
  }

  /**
   * Insert into bounded LRU cache, evicting the oldest entry when capacity is exceeded.
   */
  private setCache(entry: PrefetchedTrack) {
    if (this.cache.has(entry.songId)) {
      this.cache.delete(entry.songId)
    } else if (this.cache.size >= this.maxCacheSize) {
      // Evict oldest entry (first item in Map iterator)
      const oldestKey = this.cache.keys().next().value
      if (oldestKey) {
        this.cache.delete(oldestKey)
      }
    }

    this.cache.set(entry.songId, entry)
  }

  /**
   * Checks if global rate limiting cooldown is active.
   */
  isRateLimited(): boolean {
    return Date.now() < this.globalCooldownUntil
  }

  /**
   * Invalidate cached entry for a song (e.g. if the audio URL expired or failed).
   */
  invalidateCache(songId: string) {
    this.cache.delete(songId)
    this.states.delete(songId)
  }

  /**
   * Resolves a track's audio source using the existing HeartTune resolution pipeline.
   * Automatically deduplicates in-flight requests and reads/writes the bounded prefetch cache.
   *
   * Shared by both proactive prefetching and instant playback resolution.
   */
  async resolveTrack(song: Song, options: { isPrefetch?: boolean } = {}): Promise<PrefetchedTrack> {
    const songId = song.id
    if (!songId) {
      throw new Error('Cannot resolve track without valid song ID')
    }

    // 1. Check in-memory bounded prefetch cache
    const cached = this.getCache(songId)
    if (cached && !cached.url.includes('preview.saavncdn.com')) {
      if (options.isPrefetch) {
        this.emitEvent('prefetch_cache_hit', { songId })
      }
      return cached
    }

    // 2. Synchronous direct check: if song already has non-preview downloadUrl
    if (!isPreviewClip(song) && song.downloadUrl && song.downloadUrl.length > 0) {
      const directUrl = getBestAudioUrl(song)
      if (directUrl && !directUrl.includes('preview.saavncdn.com')) {
        const entry: PrefetchedTrack = {
          songId,
          url: directUrl,
          song,
          resolvedAt: Date.now(),
          expiresAt: Date.now() + this.cacheTtlMs,
        }
        this.setCache(entry)
        this.states.set(songId, { status: 'ready', entry })
        if (options.isPrefetch) {
          this.emitEvent('prefetch_success', { songId, fromCache: false, isDirect: true })
        }
        return entry
      }
    }

    // 3. Request Deduplication: return existing in-flight Promise if one exists
    const existingInFlight = this.inFlight.get(songId)
    if (existingInFlight) {
      return existingInFlight
    }

    // 4. Rate-limit guard for prefetch calls
    if (options.isPrefetch && this.isRateLimited()) {
      const waitRemaining = this.globalCooldownUntil - Date.now()
      this.emitEvent('prefetch_skipped', {
        songId,
        reason: 'rate_limited_cooldown',
        retryAfterMs: waitRemaining,
      })
      throw new Error(`Prefetch skipped: Global rate limit active for another ${waitRemaining}ms`)
    }

    // 5. Create in-flight Promise and execute resolution
    this.states.set(songId, { status: 'loading', lastAttemptAt: Date.now() })
    if (options.isPrefetch) {
      this.emitEvent('prefetch_started', { songId })
    }

    const requestPromise = (async (): Promise<PrefetchedTrack> => {
      try {
        const playable = await getPlayableAudioUrl(song)
        if (!playable.url || playable.url.includes('preview.saavncdn.com')) {
          throw new Error('No valid playable audio stream returned')
        }

        const entry: PrefetchedTrack = {
          songId,
          url: playable.url,
          song: playable.song,
          resolvedAt: Date.now(),
          expiresAt: Date.now() + this.cacheTtlMs,
        }

        this.setCache(entry)
        this.states.set(songId, { status: 'ready', entry })
        this.last429DurationMs = 0

        if (options.isPrefetch) {
          this.emitEvent('prefetch_success', { songId, fromCache: false })
        }

        return entry
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err)
        const is429 =
          errorMsg.includes('429') ||
          errorMsg.toLowerCase().includes('rate limit') ||
          (typeof err === 'object' && err !== null && 'status' in err && (err as { status: unknown }).status === 429)

        if (is429) {
          // Bounded backoff
          const backoff = this.last429DurationMs
            ? Math.min(this.maxBackoffMs, this.last429DurationMs * 2)
            : this.minBackoffMs
          this.last429DurationMs = backoff
          this.globalCooldownUntil = Date.now() + backoff

          this.states.set(songId, {
            status: 'error',
            error: err instanceof Error ? err : new Error(errorMsg),
            statusCode: 429,
            retryAfterUntil: this.globalCooldownUntil,
            lastAttemptAt: Date.now(),
          })

          this.emitEvent('prefetch_429', { songId, retryAfterMs: backoff })
        } else {
          // Regular error
          const cooldown = 15000 // 15s before allowing retry
          this.states.set(songId, {
            status: 'error',
            error: err instanceof Error ? err : new Error(errorMsg),
            retryAfterUntil: Date.now() + cooldown,
            lastAttemptAt: Date.now(),
          })

          this.emitEvent('prefetch_failed', { songId, reason: errorMsg })
        }

        throw err
      } finally {
        this.inFlight.delete(songId)
      }
    })()

    this.inFlight.set(songId, requestPromise)
    return requestPromise
  }

  /**
   * Prefetch a track safely in the background.
   * Guaranteed:
   * - Never prefetches current track
   * - Never throws unhandled errors to the caller
   * - Never interrupts active playback
   * - Deduplicates concurrent calls
   */
  async prefetchTrack(song: Song | null | undefined, currentSongId?: string | null): Promise<PrefetchedTrack | null> {
    if (!song || !song.id) {
      return null
    }

    // Requirement 10: Current track must NEVER be prefetched
    if (currentSongId && song.id === currentSongId) {
      this.emitEvent('prefetch_skipped', { songId: song.id, reason: 'is_current_track' })
      return null
    }

    const currentStatus = this.getStatus(song.id)
    if (currentStatus === 'ready') {
      const cached = this.getCache(song.id)
      if (cached) {
        this.emitEvent('prefetch_cache_hit', { songId: song.id })
        return cached
      }
    }

    if (currentStatus === 'loading') {
      // In flight; return existing promise without re-initiating
      const pending = this.inFlight.get(song.id)
      if (pending) {
        return pending.catch(() => null)
      }
    }

    if (currentStatus === 'error') {
      this.emitEvent('prefetch_skipped', { songId: song.id, reason: 'recent_error_cooldown' })
      return null
    }

    if (this.isRateLimited()) {
      this.emitEvent('prefetch_skipped', { songId: song.id, reason: 'rate_limited_cooldown' })
      return null
    }

    try {
      return await this.resolveTrack(song, { isPrefetch: true })
    } catch {
      // Background prefetch failures are caught cleanly
      return null
    }
  }

  /**
   * Clear the prefetch cache and in-flight states (for test cleanup or user reset).
   */
  clear() {
    this.cache.clear()
    this.inFlight.clear()
    this.states.clear()
    this.globalCooldownUntil = 0
    this.last429DurationMs = 0
  }

  /**
   * Get current cache entries (for inspection or syncing to streamCacheRef).
   */
  getAllCached(): PrefetchedTrack[] {
    const list: PrefetchedTrack[] = []
    const now = Date.now()
    for (const [id, entry] of this.cache.entries()) {
      if (entry.expiresAt > now) {
        list.push(entry)
      } else {
        this.cache.delete(id)
      }
    }
    return list
  }
}

// Global singleton instance for use throughout HeartTune
export const prefetchManager = new PrefetchManager()
