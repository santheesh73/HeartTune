import type { LyricsProvider, NormalizedLyrics, TrackLyricsQuery } from '../types'
import { parseLrc } from '../parser'
import { findBestCandidate, type CandidateResult } from '../matcher'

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
    try {
      const url = new URL(`${LRCLIB_BASE}/get`)
      url.searchParams.set('track_name', query.name)
      url.searchParams.set('artist_name', query.artistName)
      if (query.albumName) url.searchParams.set('album_name', query.albumName)
      if (query.duration) url.searchParams.set('duration', Math.round(query.duration).toString())

      const res = await fetch(url.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        signal,
      })

      if (!res.ok) return null
      const data = await res.json()
      if (!data || (!data.plainLyrics && !data.syncedLyrics)) return null

      return this.transformCandidateToNormalized(query, data)
    } catch {
      return null
    }
  }

  private async fetchSearch(
    query: TrackLyricsQuery,
    signal?: AbortSignal
  ): Promise<NormalizedLyrics | null> {
    try {
      const url = new URL(`${LRCLIB_BASE}/search`)
      url.searchParams.set('track_name', query.name)
      url.searchParams.set('artist_name', query.artistName)

      const res = await fetch(url.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        signal,
      })

      if (!res.ok) return null
      const data = await res.json()
      if (!Array.isArray(data) || data.length === 0) return null

      // Score each candidate against current track query
      const candidates: CandidateResult[] = data.map((item: Record<string, unknown>) => ({
        id: item.id as number | string,
        trackName: (item.trackName as string) || '',
        artistName: (item.artistName as string) || '',
        albumName: item.albumName as string | undefined,
        duration: (item.duration as number) || undefined,
        plainLyrics: (item.plainLyrics as string) || null,
        syncedLyrics: (item.syncedLyrics as string) || null,
        isrc: (item.isrc as string) || null,
      }))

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
