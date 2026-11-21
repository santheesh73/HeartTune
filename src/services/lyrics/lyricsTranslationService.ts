import type {
  NormalizedLyrics,
  NormalizedLyricLine,
  LyricsTranslationVariant,
  LyricsTranslationRequest,
  LyricsTranslationResponse,
} from './types'
import { getAppCache, setAppCache } from '../../utils/appCache'
import { containsTamilScript, tamilToTanglish } from './tamilTransliteration'

// In-memory hot cache for instant 0ms access across tab switches & queue playback
const hotTranslationCache = new Map<string, LyricsTranslationVariant>()

// In-flight request deduplication map
const pendingTranslationRequests = new Map<string, Promise<LyricsTranslationVariant | null>>()

/**
 * Computes a deterministic hash of lyrics lines to ensure cache validity.
 * If provider lyrics change or reload, old translations are safely invalidated.
 */
export function computeLyricsHash(lines: NormalizedLyricLine[], plainLyrics?: string): string {
  const content = lines.length > 0
    ? lines.map((l) => `${l.id || ''}:${l.startMs}:${l.text}`).join('|')
    : plainLyrics || ''

  let hash = 0
  for (let i = 0; i < content.length; i++) {
    hash = (hash << 5) - hash + content.charCodeAt(i)
    hash |= 0 // Convert to 32bit integer
  }
  return `h_${Math.abs(hash).toString(36)}`
}

/**
 * Generates the stable cache key for a translation variant
 */
export function getTranslationCacheKey(
  trackId: string,
  mode: 'tamil' | 'tanglish',
  lyricsHash: string
): string {
  return `lyrics:${mode}:${trackId}:${lyricsHash}`
}

class LyricsTranslationService {
  /**
   * Retrieves a cached translation variant if available in memory or IndexedDB
   */
  async getCachedTranslation(
    trackId: string,
    mode: 'tamil' | 'tanglish',
    lyricsHash: string
  ): Promise<LyricsTranslationVariant | null> {
    const key = getTranslationCacheKey(trackId, mode, lyricsHash)

    // 1. Hot memory map (0ms)
    const mem = hotTranslationCache.get(key)
    if (mem && mem.status === 'available') {
      return mem
    }

    // 2. Persistent IndexedDB appCache
    try {
      const db = await getAppCache<LyricsTranslationVariant>(key)
      if (db && db.status === 'available' && (db.lines?.length > 0 || db.plainLyrics)) {
        hotTranslationCache.set(key, db)
        return db
      }
    } catch {
      // Ignore cache lookup errors
    }

    return null
  }

  /**
   * Validates translated lines against the original lyrics structure:
   * - Preserves line IDs and exact timestamps
   * - Ensures 1:1 line count matching
   */
  private validateAndAlignLines(
    originalLines: NormalizedLyricLine[],
    translatedLines: NormalizedLyricLine[]
  ): NormalizedLyricLine[] {
    if (originalLines.length === 0) return []

    // If translated lines count matches, preserve original timestamps & IDs
    if (translatedLines.length === originalLines.length) {
      return originalLines.map((orig, index) => {
        const trans = translatedLines[index]
        return {
          id: orig.id,
          startMs: orig.startMs,
          endMs: orig.endMs,
          text: trans?.text?.trim() ? trans.text : orig.text,
          words: orig.words,
        }
      })
    }

    // Fallback: If line count differed unexpectedly, map 1:1 by index safely
    return originalLines.map((orig, index) => {
      const trans = translatedLines[index]
      return {
        id: orig.id,
        startMs: orig.startMs,
        endMs: orig.endMs,
        text: trans?.text?.trim() ? trans.text : orig.text,
        words: orig.words,
      }
    })
  }

  /**
   * Core translation pipeline:
   * Original -> Tamil Semantic Translation -> Tanglish Transliteration
   *
   * Features:
   * - Lazy on-demand execution (never blocks playback)
   * - In-flight deduplication
   * - Exact timestamp preservation
   * - Offline support
   * - Race-condition safe
   */
  async getOrTranslateLyrics(
    lyrics: NormalizedLyrics,
    mode: 'tamil' | 'tanglish',
    signal?: AbortSignal
  ): Promise<LyricsTranslationVariant> {
    const trackId = lyrics.trackId
    const lyricsHash = computeLyricsHash(lyrics.lines, lyrics.plainLyrics)
    const cacheKey = getTranslationCacheKey(trackId, mode, lyricsHash)

    // 1. Check cache first
    const cached = await this.getCachedTranslation(trackId, mode, lyricsHash)
    if (cached) {
      return cached
    }

    // 2. Offline check
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine
    if (isOffline) {
      return {
        trackId,
        lyricsHash,
        mode,
        lines: lyrics.lines,
        plainLyrics: lyrics.plainLyrics,
        status: 'failed',
        cachedAt: Date.now(),
        error: 'Not available offline',
      }
    }

    // 3. Request Deduplication: reuse active in-flight request
    if (pendingTranslationRequests.has(cacheKey)) {
      const existingPromise = pendingTranslationRequests.get(cacheKey)!
      const result = await existingPromise
      if (result) return result
    }

    // 4. Client-side Fast Path:
    // If the song is ALREADY in Tamil script:
    const isAlreadyTamil = lyrics.lines.some((l) => containsTamilScript(l.text)) ||
      (lyrics.plainLyrics ? containsTamilScript(lyrics.plainLyrics) : false)

    if (isAlreadyTamil) {
      if (mode === 'tamil') {
        const variant: LyricsTranslationVariant = {
          trackId,
          lyricsHash,
          mode: 'tamil',
          lines: lyrics.lines,
          plainLyrics: lyrics.plainLyrics,
          status: 'available',
          cachedAt: Date.now(),
        }
        hotTranslationCache.set(cacheKey, variant)
        void setAppCache(cacheKey, variant, 30 * 24 * 60 * 60 * 1000)
        return variant
      }

      // If Tanglish requested on already-Tamil lyrics: convert instantly in 0ms!
      const tanglishLines = lyrics.lines.map((line) => ({
        ...line,
        text: tamilToTanglish(line.text),
      }))
      const tanglishPlain = lyrics.plainLyrics ? tamilToTanglish(lyrics.plainLyrics) : undefined

      const variant: LyricsTranslationVariant = {
        trackId,
        lyricsHash,
        mode: 'tanglish',
        lines: tanglishLines,
        plainLyrics: tanglishPlain,
        status: 'available',
        cachedAt: Date.now(),
      }
      hotTranslationCache.set(cacheKey, variant)
      void setAppCache(cacheKey, variant, 30 * 24 * 60 * 60 * 1000)
      return variant
    }

    // 5. Network fetch via Next.js backend API
    const requestPromise = (async (): Promise<LyricsTranslationVariant> => {
      try {
        const payload: LyricsTranslationRequest = {
          trackId,
          lyricsHash,
          mode,
          lines: lyrics.lines,
          plainLyrics: lyrics.plainLyrics,
          title: lyrics.title,
          artist: lyrics.artist,
        }

        const res = await fetch('/api/lyrics/translate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal,
        })

        if (!res.ok) {
          throw new Error(`Server returned ${res.status}`)
        }

        const data = (await res.json()) as LyricsTranslationResponse
        if (!data.success) {
          throw new Error(data.error || 'Translation failed')
        }

        const alignedLines = this.validateAndAlignLines(lyrics.lines, data.lines || [])

        const variant: LyricsTranslationVariant = {
          trackId,
          lyricsHash,
          mode,
          lines: alignedLines,
          plainLyrics: data.plainLyrics,
          status: 'available',
          cachedAt: Date.now(),
        }

        // Cache in memory and IndexedDB (30 days TTL)
        hotTranslationCache.set(cacheKey, variant)
        void setAppCache(cacheKey, variant, 30 * 24 * 60 * 60 * 1000)

        return variant
      } catch (err: unknown) {
        const isAborted = (err as { name?: string })?.name === 'AbortError'
        if (isAborted) {
          return {
            trackId,
            lyricsHash,
            mode,
            lines: lyrics.lines,
            plainLyrics: lyrics.plainLyrics,
            status: 'failed',
            cachedAt: Date.now(),
            error: 'Request cancelled',
          }
        }

        // Fallback: If external API fails, keep original lyrics available with error status
        console.warn(`[LyricsTranslationService] Translation failed for ${trackId}:`, err)
        return {
          trackId,
          lyricsHash,
          mode,
          lines: lyrics.lines,
          plainLyrics: lyrics.plainLyrics,
          status: 'failed',
          cachedAt: Date.now(),
          error: mode === 'tamil' ? 'Tamil lyrics unavailable' : 'Tanglish lyrics unavailable',
        }
      } finally {
        pendingTranslationRequests.delete(cacheKey)
      }
    })()

    pendingTranslationRequests.set(cacheKey, requestPromise)
    return requestPromise
  }
}

export const lyricsTranslationService = new LyricsTranslationService()
