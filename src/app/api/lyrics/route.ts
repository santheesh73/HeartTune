import { NextRequest, NextResponse } from 'next/server'
import { cleanSoundtrackTags, cleanFeaturingArtists, extractSoundtrackMovie } from '../../../services/lyrics/matcher'

export const runtime = 'nodejs'

interface CachedItem {
  data: Record<string, unknown> | null
  timestamp: number
  isRateLimited?: boolean
}

// In-memory server cache with 24-hour TTL for found lyrics, 60s for misses
const serverLyricsCache = new Map<string, CachedItem>()
const inFlightRequests = new Map<string, Promise<Record<string, unknown> | null>>()

const USER_AGENT = 'HeartTune/2.0 (https://github.com/HeartTune; music app)'
const LRCLIB_BASE = 'https://lrclib.net/api'

// Global server rate-limit backoff tracker
let rateLimitResetTime = 0

function hasLyrics(item: Record<string, unknown> | null | undefined): boolean {
  if (!item) return false
  const plain = typeof item.plainLyrics === 'string' && item.plainLyrics.trim().length > 0
  const synced = typeof item.syncedLyrics === 'string' && item.syncedLyrics.trim().length > 0
  return plain || synced
}

async function safeFetchLrclib(url: string, signal?: AbortSignal): Promise<Response | null> {
  if (Date.now() < rateLimitResetTime) {
    return null
  }

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal,
    })

    if (res.status === 429 || res.status === 503) {
      const retryAfter = Number(res.headers.get('retry-after')) || 5
      rateLimitResetTime = Date.now() + Math.min(retryAfter * 1000, 10000)
      return null
    }

    return res
  } catch {
    return null
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const rawName = (searchParams.get('name') || '').trim()
  const rawArtist = (searchParams.get('artist') || '').trim()
  const extractedMovie = extractSoundtrackMovie(rawName)
  const album = (searchParams.get('album') || '').trim() || extractedMovie || ''
  const durationStr = searchParams.get('duration')
  const duration = durationStr ? Number(durationStr) : undefined

  if (!rawName) {
    return NextResponse.json({ success: false, error: 'Missing track name' }, { status: 400 })
  }

  const cleanName = cleanSoundtrackTags(cleanFeaturingArtists(rawName)) || rawName
  const namesToTry = [cleanName]
  if (cleanName.toLowerCase() !== rawName.toLowerCase()) {
    namesToTry.push(rawName)
  }

  // Parse all individual artist tokens (e.g. "Anirudh Ravichander, Nakash Aziz, In..." -> ["Anirudh Ravichander", "Nakash Aziz"])
  const artistTokens = rawArtist
    .split(/[,&/]|feat\.?|ft\.?/i)
    .map((a) => a.trim().replace(/\.+$/, ''))
    .filter((a) => a.length >= 2)
  if (artistTokens.length === 0 && rawArtist) {
    artistTokens.push(rawArtist)
  }

  const cacheKey = `${cleanName.toLowerCase()}|${artistTokens.join(',').toLowerCase()}|${duration ? Math.round(duration) : ''}`

  // 1. Check server cache
  const cached = serverLyricsCache.get(cacheKey)
  if (cached) {
    const ttl = cached.data
      ? 24 * 60 * 60 * 1000 // 24 hours for successful hits
      : cached.isRateLimited
      ? 10 * 1000 // 10s for temporary rate-limit backoffs
      : 60 * 1000 // 60s for misses
    if (Date.now() - cached.timestamp < ttl) {
      return NextResponse.json({ success: true, lyrics: cached.data })
    }
  }

  // 2. Deduplicate in-flight server requests
  if (inFlightRequests.has(cacheKey)) {
    const existing = await inFlightRequests.get(cacheKey)
    return NextResponse.json({ success: true, lyrics: existing ?? null })
  }

  const fetchPromise = (async (): Promise<Record<string, unknown> | null> => {
    try {
      // Step A: Search by track_name parameter FIRST (single request, finds multi-artist/soundtrack tracks instantly)
      const trackSearchUrl = new URL(`${LRCLIB_BASE}/search`)
      trackSearchUrl.searchParams.set('track_name', cleanName)
      const trackSearchRes = await safeFetchLrclib(trackSearchUrl.toString(), req.signal)
      if (trackSearchRes && trackSearchRes.ok) {
        const list = (await trackSearchRes.json()) as Record<string, unknown>[]
        if (Array.isArray(list) && list.length > 0) {
          const withLyrics = list.filter((item) => hasLyrics(item))
          if (withLyrics.length > 0) {
            // Find match by album or any matching artist
            const matched = withLyrics.find((item) => {
              const itemArtist = String(item.artistName || '').toLowerCase()
              const itemAlbum = String(item.albumName || '').toLowerCase()
              const matchesAlbum = album && itemAlbum.includes(album.toLowerCase())
              const matchesArtist = artistTokens.some((tok) => itemArtist.includes(tok.toLowerCase()))
              return matchesAlbum || matchesArtist
            })

            if (matched) return matched
            return withLyrics[0] // Best track-name match with lyrics
          }
        }
      }

      // Step B: Exact lookup with primary artist & clean name
      const primaryArtist = artistTokens[0] || rawArtist
      if (primaryArtist) {
        const getUrl = new URL(`${LRCLIB_BASE}/get`)
        getUrl.searchParams.set('track_name', cleanName)
        getUrl.searchParams.set('artist_name', primaryArtist)
        if (album) getUrl.searchParams.set('album_name', album)
        if (duration && duration > 0) getUrl.searchParams.set('duration', Math.round(duration).toString())

        const res = await safeFetchLrclib(getUrl.toString(), req.signal)
        if (res && res.ok) {
          const data = (await res.json()) as Record<string, unknown>
          if (hasLyrics(data)) {
            return data
          }
        }
      }

      // Step C: Full-text search with cleanName and album/first artist
      const searchQueries = [
        album ? `${cleanName} ${album}`.trim() : `${cleanName} ${artistTokens[0] || ''}`.trim(),
        cleanName,
      ]

      for (const queryText of searchQueries) {
        const searchUrl = new URL(`${LRCLIB_BASE}/search`)
        searchUrl.searchParams.set('q', queryText)
        const searchRes = await safeFetchLrclib(searchUrl.toString(), req.signal)
        if (searchRes && searchRes.ok) {
          const list = (await searchRes.json()) as Record<string, unknown>[]
          if (Array.isArray(list) && list.length > 0) {
            const withLyrics = list.filter((item) => hasLyrics(item))
            if (withLyrics.length > 0) {
              const matched = withLyrics.find((item) => {
                const itemArtist = String(item.artistName || '').toLowerCase()
                const itemAlbum = String(item.albumName || '').toLowerCase()
                const matchesAlbum = album && itemAlbum.includes(album.toLowerCase())
                const matchesArtist = artistTokens.some((tok) => itemArtist.includes(tok.toLowerCase()))
                return matchesAlbum || matchesArtist
              })
              if (matched) return matched
              return withLyrics[0]
            }
          }
        }
      }

      return null
    } catch {
      return null
    } finally {
      inFlightRequests.delete(cacheKey)
    }
  })()

  inFlightRequests.set(cacheKey, fetchPromise)
  const result = await fetchPromise
  const isCurrentlyRateLimited = Date.now() < rateLimitResetTime

  serverLyricsCache.set(cacheKey, {
    data: result,
    timestamp: Date.now(),
    isRateLimited: isCurrentlyRateLimited,
  })

  return NextResponse.json({ success: true, lyrics: result })
}
