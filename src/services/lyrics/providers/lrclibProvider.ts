import type { LyricsProvider, NormalizedLyrics, TrackLyricsQuery } from '../types'
import { parseLrc } from '../parser'
import {
  findBestCandidate,
  cleanSoundtrackTags,
  cleanFeaturingArtists,
  type CandidateResult,
} from '../matcher'

const LRCLIB_BASE = 'https://lrclib.net/api'
const USER_AGENT = 'HeartTune/2.0 (https://github.com/HeartTune; music app)'

export class LrclibProvider implements LyricsProvider {
  readonly id = 'lrclib'
  readonly name = 'LRCLIB'

  async searchLyrics(
    query: TrackLyricsQuery,
    signal?: AbortSignal
  ): Promise<NormalizedLyrics | null> {
    try {
      // 1. Try exact lookup first if duration is available
      if (query.duration && query.duration > 0) {
        const exactResult = await this.fetchExact(query, signal)
        if (exactResult) {
          return exactResult
        }
      }

      // 2. Fallback to candidate search and score matches
      return await this.fetchSearch(query, signal)
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') {
        return null
      }
      console.warn('[LrclibProvider] Search failed:', err)
      return null
    }
  }

  private async fetchExact(
    query: TrackLyricsQuery,
    signal?: AbortSignal
  ): Promise<NormalizedLyrics | null> {
    const rawName = query.name.trim()
    const cleanName = cleanSoundtrackTags(cleanFeaturingArtists(rawName))
    const namesToTry = [rawName]
    if (cleanName && cleanName.toLowerCase() !== rawName.toLowerCase()) {
      namesToTry.push(cleanName)
    }

    for (const trackName of namesToTry) {
      try {
        const url = new URL(`${LRCLIB_BASE}/get`)
        url.searchParams.set('track_name', trackName)
        url.searchParams.set('artist_name', query.artistName)
        if (query.albumName) url.searchParams.set('album_name', query.albumName)
        if (query.duration) url.searchParams.set('duration', Math.round(query.duration).toString())

        const res = await fetch(url.toString(), {
          headers: { 'User-Agent': USER_AGENT },
          signal,
        })

        if (!res.ok) continue
        const data = await res.json()
        if (!data || (!data.plainLyrics && !data.syncedLyrics)) continue

        return this.transformCandidateToNormalized(query, data)
      } catch {
        continue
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
      const primaryArtist = query.artistName.split(/[,&/]|feat\.?|ft\.?/)[0].trim()

      const searchUrls: string[] = []

      // 1. Precise search with cleaned title and artist
      const u1 = new URL(`${LRCLIB_BASE}/search`)
      u1.searchParams.set('track_name', cleanName)
      if (primaryArtist) u1.searchParams.set('artist_name', primaryArtist)
      searchUrls.push(u1.toString())

      // 2. Full text query with title + primary artist
      const u2 = new URL(`${LRCLIB_BASE}/search`)
      u2.searchParams.set('q', `${cleanName} ${primaryArtist}`.trim())
      searchUrls.push(u2.toString())

      // 3. Fallback title-only query if distinct from raw name
      if (cleanName !== rawName) {
        const u3 = new URL(`${LRCLIB_BASE}/search`)
        u3.searchParams.set('q', cleanName)
        searchUrls.push(u3.toString())
      }

      // Execute queries in parallel
      const responses = await Promise.all(
        searchUrls.map(url =>
          fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal })
            .then(res => (res.ok ? res.json() : []))
            .catch(() => [])
        )
      )

      // Deduplicate items across search responses
      const candidateMap = new Map<string | number, CandidateResult>()
      for (const list of responses) {
        if (!Array.isArray(list)) continue
        for (const item of list as Record<string, unknown>[]) {
          const key = (item.id as number | string) ?? `${item.trackName}:${item.artistName}:${item.duration}`
          if (!candidateMap.has(key)) {
            candidateMap.set(key, {
              id: item.id as number | string,
              trackName: (item.trackName as string) || '',
              artistName: (item.artistName as string) || '',
              albumName: item.albumName as string | undefined,
              duration: (item.duration as number) || undefined,
              plainLyrics: (item.plainLyrics as string) || null,
              syncedLyrics: (item.syncedLyrics as string) || null,
              isrc: (item.isrc as string) || null,
            })
          }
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
  ): NormalizedLyrics {
    const syncedLyrics = candidate.syncedLyrics?.trim() || undefined
    const plainLyrics = candidate.plainLyrics?.trim() || undefined
    const lines = syncedLyrics ? parseLrc(syncedLyrics) : []
    const isSynced = lines.length > 0

    return {
      trackId: query.id,
      title: candidate.trackName || query.name,
      artist: candidate.artistName || query.artistName,
      album: candidate.albumName || query.albumName,
      duration: candidate.duration || query.duration,
      synced: isSynced,
      lines,
      plainLyrics: plainLyrics || (lines.length > 0 ? lines.map(l => l.text).join('\n') : undefined),
      syncedLyricsRaw: syncedLyrics,
      provider: this.id,
      providerTrackId: candidate.id,
      cachedAt: Date.now(),
      source: 'network',
    }
  }
}

export const lrclibProvider = new LrclibProvider()
