import type { LyricsProvider, NormalizedLyrics, TrackLyricsQuery } from '../types'
import { parseUnifiedLyrics } from '../parser'
import {
  findBestCandidate,
  cleanSoundtrackTags,
  cleanFeaturingArtists,
  type CandidateResult,
} from '../matcher'

const LRCLIB_BASE = 'https://lrclib.net/api'
const USER_AGENT = 'HeartTune/2.0 (https://github.com/HeartTune; music app)'

async function fetchLrclibWithRetry(
  url: string,
  signal?: AbortSignal,
  maxRetries = 1
): Promise<Response | null> {
  // Hard guard: Browser MUST NEVER call LRCLIB directly to prevent CORS policy blocks and rate limit issues
  if (typeof window !== 'undefined') {
    return null
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) return null
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal,
      })
      if (res.status === 429 || res.status === 503) {
        if (attempt < maxRetries && !signal?.aborted) {
          const retryAfter = Number(res.headers.get('retry-after')) || 1
          await new Promise((resolve) => setTimeout(resolve, Math.min(retryAfter * 1000, 1500)))
          continue
        }
      }
      return res
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') return null
      if (attempt < maxRetries && !signal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 600))
        continue
      }
      return null
    }
  }
  return null
}

export class LrclibProvider implements LyricsProvider {
  readonly id = 'lrclib'
  readonly name = 'LRCLIB'

  async searchLyrics(
    query: TrackLyricsQuery,
    signal?: AbortSignal
  ): Promise<NormalizedLyrics | null> {
    try {
      // In the browser: use Next.js /api/lyrics server proxy to prevent CORS errors and 429 rate limits
      if (typeof window !== 'undefined') {
        return await this.fetchViaProxy(query, signal)
      }

      // 1. Try exact lookup first (fast, reliable, handles primary artist & duration)
      const exactResult = await this.fetchExact(query, signal)
      if (exactResult && (exactResult.lines.length > 0 || exactResult.plainLyrics)) {
        return exactResult
      }

      // 2. Fallback to candidate search and score matches
      const searchResult = await this.fetchSearch(query, signal)
      if (searchResult && (searchResult.lines.length > 0 || searchResult.plainLyrics)) {
        return searchResult
      }

      return null
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') {
        return null
      }
      return null
    }
  }

  private async fetchViaProxy(
    query: TrackLyricsQuery,
    signal?: AbortSignal
  ): Promise<NormalizedLyrics | null> {
    try {
      const url = new URL('/api/lyrics', window.location.origin)
      url.searchParams.set('name', query.name)
      url.searchParams.set('artist', query.artistName)
      if (query.albumName) url.searchParams.set('album', query.albumName)
      if (query.duration && query.duration > 0) url.searchParams.set('duration', query.duration.toString())

      const res = await fetch(url.toString(), { signal })
      if (!res.ok) return null

      const data = await res.json()
      if (data?.success && data?.lyrics) {
        return this.transformCandidateToNormalized(query, data.lyrics as CandidateResult)
      }
      return null
    } catch {
      return null
    }
  }

  private async fetchExact(
    query: TrackLyricsQuery,
    signal?: AbortSignal
  ): Promise<NormalizedLyrics | null> {
    const rawName = query.name.trim()
    const cleanName = cleanSoundtrackTags(cleanFeaturingArtists(rawName)) || rawName
    const namesToTry = [cleanName]
    if (cleanName.toLowerCase() !== rawName.toLowerCase()) {
      namesToTry.push(rawName)
    }

    const artistTokens = query.artistName
      .split(/[,&/]|feat\.?|ft\.?/i)
      .map((a) => a.trim().replace(/\.+$/, ''))
      .filter((a) => a.length >= 2)
    const primaryArtist = artistTokens[0] || query.artistName.trim()
    const artistsToTry = artistTokens.length > 0 ? artistTokens : [primaryArtist]

    for (const trackName of namesToTry) {
      for (const artist of artistsToTry) {
        if (!artist) continue

        // First attempt: with duration if available
        if (query.duration && query.duration > 0) {
          try {
            const url = new URL(`${LRCLIB_BASE}/get`)
            url.searchParams.set('track_name', trackName)
            url.searchParams.set('artist_name', artist)
            if (query.albumName) url.searchParams.set('album_name', query.albumName)
            url.searchParams.set('duration', Math.round(query.duration).toString())

            const res = await fetchLrclibWithRetry(url.toString(), signal)
            if (res && res.ok) {
              const data = await res.json()
              if (data && (data.plainLyrics || data.syncedLyrics)) {
                return this.transformCandidateToNormalized(query, data)
              }
            }
          } catch {
            // Continue to fallback without duration
          }
        }

        // Second attempt: without duration / album constraint for resilient match
        try {
          const url = new URL(`${LRCLIB_BASE}/get`)
          url.searchParams.set('track_name', trackName)
          url.searchParams.set('artist_name', artist)

          const res = await fetchLrclibWithRetry(url.toString(), signal)
          if (res && res.ok) {
            const data = await res.json()
            if (data && (data.plainLyrics || data.syncedLyrics)) {
              return this.transformCandidateToNormalized(query, data)
            }
          }
        } catch {
          continue
        }
      }
    }

    return null
  }

  private async fetchSearch(
    query: TrackLyricsQuery,
    signal?: AbortSignal
  ): Promise<NormalizedLyrics | null> {
    try {
      const rawName = query.name.trim()
      const cleanName = cleanSoundtrackTags(cleanFeaturingArtists(rawName)) || rawName
      const artistTokens = query.artistName
        .split(/[,&/]|feat\.?|ft\.?/i)
        .map((a) => a.trim().replace(/\.+$/, ''))
        .filter((a) => a.length >= 2)
      const primaryArtist = artistTokens[0] || query.artistName.trim()

      const searchUrls: string[] = []

      // 1. Search with title + primary artist
      const u1 = new URL(`${LRCLIB_BASE}/search`)
      u1.searchParams.set('q', `${cleanName} ${primaryArtist}`.trim())
      searchUrls.push(u1.toString())

      // 2. Track name query
      const u2 = new URL(`${LRCLIB_BASE}/search`)
      u2.searchParams.set('track_name', cleanName)
      searchUrls.push(u2.toString())

      // 3. Fallback title-only query if distinct
      if (cleanName !== rawName) {
        const u3 = new URL(`${LRCLIB_BASE}/search`)
        u3.searchParams.set('q', cleanName)
        searchUrls.push(u3.toString())
      }

      const candidateMap = new Map<string | number, CandidateResult>()

      for (const url of searchUrls) {
        if (signal?.aborted) break
        try {
          const res = await fetchLrclibWithRetry(url, signal)
          if (res && res.ok) {
            const list = await res.json()
            if (Array.isArray(list)) {
              for (const item of list as Record<string, unknown>[]) {
                const plainLyrics = typeof item.plainLyrics === 'string' ? item.plainLyrics.trim() : ''
                const syncedLyrics = typeof item.syncedLyrics === 'string' ? item.syncedLyrics.trim() : ''
                if (!plainLyrics && !syncedLyrics) {
                  continue // Never consider candidate entries that have empty or null lyrics
                }

                const key =
                  (item.id as number | string) ??
                  `${item.trackName}:${item.artistName}:${item.duration}`
                if (!candidateMap.has(key)) {
                  candidateMap.set(key, {
                    id: item.id as number | string,
                    trackName: (item.trackName as string) || '',
                    artistName: (item.artistName as string) || '',
                    albumName: item.albumName as string | undefined,
                    duration: (item.duration as number) || undefined,
                    plainLyrics: plainLyrics || null,
                    syncedLyrics: syncedLyrics || null,
                    isrc: (item.isrc as string) || null,
                  })
                }
              }
            }
          }
        } catch {
          // Continue to next search url
        }

        // If we found candidates with lyrics, no need to fire more search queries
        if (candidateMap.size > 0) {
          break
        }
      }

      const candidates = Array.from(candidateMap.values())
      if (candidates.length === 0) return null

      const best = findBestCandidate(query, candidates)
      if (!best || !best.isAcceptable) {
        return null
      }

      return this.transformCandidateToNormalized(query, best.candidate)
    } catch {
      return null
    }
  }

  private transformCandidateToNormalized(
    query: TrackLyricsQuery,
    candidate: CandidateResult
  ): NormalizedLyrics | null {
    const syncedLyrics = candidate.syncedLyrics?.trim() || undefined
    const plainLyrics = candidate.plainLyrics?.trim() || undefined
    const lyricsfile = candidate.lyricsfile?.trim() || undefined
    const { lines, hasWordSync } = parseUnifiedLyrics(syncedLyrics, lyricsfile)
    const isSynced = lines.length > 0

    if (lines.length === 0 && !plainLyrics) {
      return null
    }

    return {
      trackId: query.id,
      title: candidate.trackName || query.name,
      artist: candidate.artistName || query.artistName,
      album: candidate.albumName || query.albumName,
      duration: candidate.duration || query.duration,
      synced: isSynced,
      hasWordSync: hasWordSync || Boolean(candidate.hasWordSync),
      lines,
      plainLyrics: plainLyrics || (lines.length > 0 ? lines.map(l => l.text).join('\n') : undefined),
      syncedLyricsRaw: syncedLyrics,
      lyricsfileRaw: lyricsfile,
      provider: this.id,
      providerTrackId: candidate.id,
      cachedAt: Date.now(),
      source: 'network',
    }
  }
}

export const lrclibProvider = new LrclibProvider()
