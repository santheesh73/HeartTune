import type {
  NormalizedLyrics,
  TrackLyricsQuery,
  LyricsProvider,
  LyricsDiagnosticEvent,
} from './types'
import { lrclibProvider } from './providers/lrclibProvider'
import { getAppCache, setAppCache } from '../../utils/appCache'
import { offlineRepository } from '../../utils/downloads'
import { parseLrc } from './parser'
import type { Song } from '../../types'
import { getArtistNames } from '../../api/saavn'

// In-memory hot cache for instant 0ms access during playback and queue navigation
const hotLyricsCache = new Map<string, NormalizedLyrics>()

// In-flight request deduplication map
const pendingRequests = new Map<string, Promise<NormalizedLyrics | null>>()

// Controlled diagnostics flag
const DEBUG_DIAGNOSTICS = process.env.NODE_ENV !== 'production'

function logDiagnostic(event: LyricsDiagnosticEvent, payload: Record<string, unknown>) {
  if (DEBUG_DIAGNOSTICS) {
    console.log(`[LyricsService][${event}]`, payload)
  }
}

class LyricsService {
  private providers: LyricsProvider[] = [lrclibProvider]
  private currentRequestId = 0

  /**
   * Helper to build a clean query from a HeartTune Song object
   */
  createQuery(song: Song): TrackLyricsQuery {
    const artistName = getArtistNames(song) || ''
    return {
      id: song.id,
      name: song.name,
      artistName,
      albumName: song.album?.name,
      duration: song.duration ? Number(song.duration) : undefined,
    }
  }

  /**
   * Primary entry point: Resolves lyrics for the currently playing track.
   * Employs Cache-First (Memory -> IndexedDB -> Downloads -> Network Provider).
   * Enforces race-condition protection and request deduplication.
   */
  async getLyricsForSong(
    song: Song,
    options?: { signal?: AbortSignal; onStateChange?: (loading: boolean) => void }
  ): Promise<NormalizedLyrics | null> {
    if (!song || !song.id) return null

    const trackId = song.id
    const requestId = ++this.currentRequestId
    const query = this.createQuery(song)

    logDiagnostic('LYRICS_REQUEST', { trackId, title: query.name, artist: query.artistName, requestId })

    // 1. Check in-memory hot cache (0ms lookup)
    const memCached = hotLyricsCache.get(trackId)
    if (memCached) {
      logDiagnostic('LYRICS_CACHE_HIT', { trackId, source: 'memory', synced: memCached.synced })
      return memCached
    }

    // 2. Check persistent app cache (IndexedDB)
    try {
      const dbCached = await getAppCache<NormalizedLyrics>(`lyrics_${trackId}`)
      if (dbCached && dbCached.lines) {
        hotLyricsCache.set(trackId, { ...dbCached, source: 'cache' })
        logDiagnostic('LYRICS_CACHE_HIT', { trackId, source: 'appCache_indexeddb', synced: dbCached.synced })
        return dbCached
      }
    } catch {
      // Ignore cache read errors
    }

    // 3. Check offline downloads storage
    try {
      const downloaded = await offlineRepository.getDownloadedSong(trackId)
      if (downloaded?.lyrics) {
        const rawSynced = downloaded.lyrics.syncedLyrics
        const rawPlain = downloaded.lyrics.plainLyrics
        const lines = rawSynced ? parseLrc(rawSynced) : []
        const isSynced = lines.length > 0

        const offlineLyrics: NormalizedLyrics = {
          trackId,
          title: song.name,
          artist: query.artistName,
          album: song.album?.name,
          duration: song.duration ? Number(song.duration) : undefined,
          synced: isSynced,
          lines,
          plainLyrics: rawPlain || undefined,
          syncedLyricsRaw: rawSynced || undefined,
          provider: 'offline_download',
          cachedAt: Date.now(),
          source: 'offline_download',
        }

        hotLyricsCache.set(trackId, offlineLyrics)
        logDiagnostic('LYRICS_CACHE_HIT', { trackId, source: 'offline_download', synced: isSynced })
        return offlineLyrics
      }
    } catch {
      // Ignore offline download lookup errors
    }

    logDiagnostic('LYRICS_CACHE_MISS', { trackId })

    // If device is offline and no cached lyrics exist, do not waste network cycles
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      logDiagnostic('LYRICS_OFFLINE_FALLBACK', { trackId })
      return null
    }

    // 4. Request Deduplication: reuse in-flight network request if already active
    if (pendingRequests.has(trackId)) {
      return pendingRequests.get(trackId)!
    }

    // 5. Fetch from network provider with race-condition guard
    const fetchPromise = (async (): Promise<NormalizedLyrics | null> => {
      options?.onStateChange?.(true)

      try {
        let result: NormalizedLyrics | null = null

        for (const provider of this.providers) {
          if (options?.signal?.aborted) break

          try {
            result = await provider.searchLyrics(query, options?.signal)
            if (result && (result.lines.length > 0 || result.plainLyrics)) {
              logDiagnostic('LYRICS_PROVIDER_RESPONSE', {
                trackId,
                provider: provider.name,
                synced: result.synced,
                lineCount: result.lines.length,
              })
              break
            }
          } catch (err) {
            console.warn(`[LyricsService] Provider ${provider.name} failed:`, err)
          }
        }

        // Verify request is not stale (race condition protection)
        if (requestId !== this.currentRequestId) {
          logDiagnostic('LYRICS_MATCH_RESULT', { trackId, status: 'DISCARDED_STALE_REQUEST' })
          return null
        }

        if (result) {
          // Store in memory
          hotLyricsCache.set(trackId, result)

          // Persist in IndexedDB (14 days TTL)
          void setAppCache(`lyrics_${trackId}`, result, 14 * 24 * 60 * 60 * 1000)

          // If the song is already downloaded, sync lyrics to downloaded entry too
          void this.syncToDownloadedSong(trackId, result)
        }

        return result
      } finally {
        pendingRequests.delete(trackId)
        options?.onStateChange?.(false)
      }
    })()

    pendingRequests.set(trackId, fetchPromise)
    return fetchPromise
  }

  /**
   * Pre-fetches and caches lyrics for the next upcoming song in the queue (low-priority).
   */
  async prefetchNextTrackLyrics(nextSong: Song): Promise<void> {
    if (!nextSong || !nextSong.id) return
    const trackId = nextSong.id

    if (hotLyricsCache.has(trackId) || pendingRequests.has(trackId)) {
      return
    }

    try {
      const cached = await getAppCache<NormalizedLyrics>(`lyrics_${trackId}`)
      if (cached) {
        hotLyricsCache.set(trackId, cached)
        return
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return
      }

      // Background fetch
      const query = this.createQuery(nextSong)
      const lyrics = await lrclibProvider.searchLyrics(query)
      if (lyrics) {
        hotLyricsCache.set(trackId, lyrics)
        void setAppCache(`lyrics_${trackId}`, lyrics, 14 * 24 * 60 * 60 * 1000)
      }
    } catch {
      // Prefetch failures are silent
    }
  }

  /**
   * Clears in-memory hot cache if needed (e.g. user manually requests fresh reload)
   */
  invalidateTrackLyrics(trackId: string): void {
    hotLyricsCache.delete(trackId)
  }

  private async syncToDownloadedSong(trackId: string, lyrics: NormalizedLyrics): Promise<void> {
    try {
      const downloaded = await offlineRepository.getDownloadedSong(trackId)
      if (downloaded && downloaded.blob && !downloaded.lyrics) {
        downloaded.lyrics = {
          plainLyrics: lyrics.plainLyrics || null,
          syncedLyrics: lyrics.syncedLyricsRaw || null,
        }
        // Save back with lyrics attached
        await offlineRepository.saveDownloadedSong(
          downloaded.song,
          downloaded.blob,
          downloaded.artworkBlob,
          downloaded.lyrics
        )
      }
    } catch {
      // Ignore background sync errors
    }
  }
}

export const lyricsService = new LyricsService()
