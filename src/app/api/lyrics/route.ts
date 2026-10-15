import { NextRequest, NextResponse } from 'next/server'
import {
  cleanSoundtrackTags,
  cleanFeaturingArtists,
  extractSoundtrackMovie,
} from '../../../services/lyrics/matcher'

export const runtime = 'nodejs'

interface CachedItem {
  data: Record<string, unknown> | null
  timestamp: number
  isDefinitiveMiss?: boolean
}

// In-memory server cache with 24-hour TTL for found lyrics, 60s for definitive empty responses
const serverLyricsCache = new Map<string, CachedItem>()
const inFlightRequests = new Map<string, Promise<Record<string, unknown> | null>>()

const USER_AGENT = 'HeartTune/2.0 (https://github.com/HeartTune; music app)'
const LRCLIB_BASE = 'https://lrclib.net/api'

function hasLyrics(item: Record<string, unknown> | null | undefined): boolean {
  if (!item) return false
  const plain = typeof item.plainLyrics === 'string' && item.plainLyrics.trim().length > 0
  const synced = typeof item.syncedLyrics === 'string' && item.syncedLyrics.trim().length > 0
  return plain || synced
}

/**
 * Resilient fetch from LRCLIB with backoff retries for 429 / 503 errors.
 */
async function safeFetchLrclib(
  url: string,
  signal?: AbortSignal,
  maxRetries = 2
): Promise<Response | null> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) return null

    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
        },
        signal,
      })

      if (res.status === 429 || res.status === 503) {
        if (attempt < maxRetries && !signal?.aborted) {
          const retryHeader = Number(res.headers.get('retry-after')) || 1
          const delay = Math.min(retryHeader * 500, 1200) + Math.random() * 200
          await new Promise((resolve) => setTimeout(resolve, delay))
          continue
        }
        return null
      }

      return res
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') return null
      if (attempt < maxRetries && !signal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 400 + Math.random() * 200))
        continue
      }
      return null
    }
  }
  return null
}

/**
 * Fallback to free public lyrics API (Lyrics.ovh) for tracks unlisted on LRCLIB.
 */
async function fetchLyricsOvh(
  artist: string,
  title: string,
  signal?: AbortSignal
): Promise<Record<string, unknown> | null> {
  if (!artist || !title) return null
  try {
    const ovhUrl = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`
    const res = await fetch(ovhUrl, {
      headers: { Accept: 'application/json' },
      signal,
    })
    if (res.ok) {
      const json = (await res.json()) as { lyrics?: string }
      if (typeof json.lyrics === 'string' && json.lyrics.trim().length > 0) {
        return {
          id: `ovh-${Date.now()}`,
          trackName: title,
          artistName: artist,
          plainLyrics: json.lyrics.trim(),
          syncedLyrics: null,
          instrumental: false,
        }
      }
    }
    return null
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
  const subTitle = cleanName.split(/\s*[-–—]\s*/)[0].trim()

  const titleVariants = Array.from(
    new Set([cleanName, subTitle, rawName].filter((t) => Boolean(t && t.length >= 2)))
  )

  const artistTokens = rawArtist
    .split(/[,&/]|feat\.?|ft\.?/i)
    .map((a) => a.trim().replace(/\.+$/, ''))
    .filter((a) => a.length >= 2)
  if (artistTokens.length === 0 && rawArtist) {
    artistTokens.push(rawArtist)
  }
  const primaryArtist = artistTokens[0] || rawArtist

  const cacheKey = `${cleanName.toLowerCase()}|${artistTokens.join(',').toLowerCase()}|${duration ? Math.round(duration) : ''}`

  // 1. Check in-memory server cache
  const cached = serverLyricsCache.get(cacheKey)
  if (cached) {
    const ttl = cached.data
      ? 24 * 60 * 60 * 1000 // 24 hours for successful hits
      : 60 * 1000 // 60s for definitive empty responses
    if (Date.now() - cached.timestamp < ttl) {
      return NextResponse.json(
        { success: true, lyrics: cached.data },
        {
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': cached.data ? 'public, max-age=86400' : 'public, max-age=60',
          },
        }
      )
    }
  }

  // 2. Deduplicate in-flight server requests for the same song
  if (inFlightRequests.has(cacheKey)) {
    const existing = await inFlightRequests.get(cacheKey)
    return NextResponse.json(
      { success: true, lyrics: existing ?? null },
      { headers: { 'Access-Control-Allow-Origin': '*' } }
    )
  }

  let definitiveMiss = false

  const fetchPromise = (async (): Promise<Record<string, unknown> | null> => {
    try {
      // Step A: Search LRCLIB using title variants (handles soundtracks, single titles, & regional names)
      for (const titleCandidate of titleVariants) {
        if (req.signal.aborted) break

        const searchUrl = new URL(`${LRCLIB_BASE}/search`)
        searchUrl.searchParams.set('q', titleCandidate)

        const searchRes = await safeFetchLrclib(searchUrl.toString(), req.signal)
        if (searchRes && searchRes.ok) {
          const list = (await searchRes.json()) as Record<string, unknown>[]
          if (Array.isArray(list)) {
            const withLyrics = list.filter((item) => hasLyrics(item))
            if (withLyrics.length > 0) {
              // Priority 1: Match by movie/album and any artist token
              const bestMatch = withLyrics.find((item) => {
                const itemArtist = String(item.artistName || '').toLowerCase()
                const itemAlbum = String(item.albumName || '').toLowerCase()
                const matchesAlbum = album && itemAlbum.includes(album.toLowerCase())
                const matchesArtist = artistTokens.some((tok) =>
                  itemArtist.includes(tok.toLowerCase())
                )
                return matchesAlbum && matchesArtist
              })
              if (bestMatch) return bestMatch

              // Priority 2: Match by movie/album OR matching artist token
              const secondaryMatch = withLyrics.find((item) => {
                const itemArtist = String(item.artistName || '').toLowerCase()
                const itemAlbum = String(item.albumName || '').toLowerCase()
                const matchesAlbum = album && itemAlbum.includes(album.toLowerCase())
                const matchesArtist = artistTokens.some((tok) =>
                  itemArtist.includes(tok.toLowerCase())
                )
                return matchesAlbum || matchesArtist
              })
              if (secondaryMatch) return secondaryMatch

              // Priority 3: First result with lyrics if title matches closely
              const exactTitleMatch = withLyrics.find((item) => {
                const itemTrack = String(item.trackName || '').toLowerCase()
                return (
                  itemTrack === titleCandidate.toLowerCase() ||
                  itemTrack.startsWith(titleCandidate.toLowerCase())
                )
              })
              if (exactTitleMatch) return exactTitleMatch

              return withLyrics[0]
            }
          }
        }
      }

      // Step B: Exact lookup with primary artist & clean title
      if (primaryArtist) {
        for (const titleCandidate of [cleanName, subTitle]) {
          if (req.signal.aborted) break

          const getUrl = new URL(`${LRCLIB_BASE}/get`)
          getUrl.searchParams.set('track_name', titleCandidate)
          getUrl.searchParams.set('artist_name', primaryArtist)
          if (album) getUrl.searchParams.set('album_name', album)
          if (duration && duration > 0) {
            getUrl.searchParams.set('duration', Math.round(duration).toString())
          }

          const res = await safeFetchLrclib(getUrl.toString(), req.signal)
          if (res && res.ok) {
            const data = (await res.json()) as Record<string, unknown>
            if (hasLyrics(data)) {
              return data
            }
          }
        }
      }

      // Step C: Fallback to Lyrics.ovh for plain lyrics
      const ovhLyrics = await fetchLyricsOvh(
        primaryArtist,
        subTitle || cleanName,
        req.signal
      )
      if (ovhLyrics) {
        return ovhLyrics
      }

      definitiveMiss = true
      return null
    } catch {
      return null
    } finally {
      inFlightRequests.delete(cacheKey)
    }
  })()

  inFlightRequests.set(cacheKey, fetchPromise)
  const result = await fetchPromise

  if (result || definitiveMiss) {
    serverLyricsCache.set(cacheKey, {
      data: result,
      timestamp: Date.now(),
      isDefinitiveMiss: definitiveMiss,
    })
  }

  return NextResponse.json(
    { success: true, lyrics: result },
    {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': result ? 'public, max-age=86400' : 'public, max-age=60',
      },
    }
  )
}
