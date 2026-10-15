import { NextRequest, NextResponse } from 'next/server'
import { cleanSoundtrackTags, cleanFeaturingArtists } from '../../../services/lyrics/matcher'

export const runtime = 'nodejs'

interface CachedItem {
  data: Record<string, unknown> | null
  timestamp: number
}

// In-memory server cache with 24-hour TTL for found lyrics, 10-minute TTL for misses
const serverLyricsCache = new Map<string, CachedItem>()
const inFlightRequests = new Map<string, Promise<Record<string, unknown> | null>>()

const USER_AGENT = 'HeartTune/2.0 (https://github.com/HeartTune; music app)'
const LRCLIB_BASE = 'https://lrclib.net/api'

// Global server rate-limit backoff tracker
let rateLimitResetTime = 0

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
  const album = (searchParams.get('album') || '').trim()
  const durationStr = searchParams.get('duration')
  const duration = durationStr ? Number(durationStr) : undefined

  if (!rawName) {
    return NextResponse.json({ success: false, error: 'Missing track name' }, { status: 400 })
  }

  const cleanName = cleanSoundtrackTags(cleanFeaturingArtists(rawName)) || rawName
  const primaryArtist = rawArtist.split(/[,&/]|feat\.?|ft\.?/)[0].trim()

  const cacheKey = `${cleanName.toLowerCase()}|${primaryArtist.toLowerCase()}|${duration ? Math.round(duration) : ''}`

  // 1. Check server cache
  const cached = serverLyricsCache.get(cacheKey)
  if (cached) {
    const ttl = cached.data ? 24 * 60 * 60 * 1000 : 10 * 60 * 1000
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
      // Step A: Exact lookup with cleanName + primaryArtist
      if (primaryArtist) {
        const getUrl = new URL(`${LRCLIB_BASE}/get`)
        getUrl.searchParams.set('track_name', cleanName)
        getUrl.searchParams.set('artist_name', primaryArtist)
        if (album) getUrl.searchParams.set('album_name', album)
        if (duration && duration > 0) getUrl.searchParams.set('duration', Math.round(duration).toString())

        const res = await safeFetchLrclib(getUrl.toString(), req.signal)
        if (res && res.ok) {
          const data = await res.json()
          if (data && (data.plainLyrics || data.syncedLyrics)) {
            return data as Record<string, unknown>
          }
        }
      }

      // Step B: Search query with cleanName + primaryArtist
      const searchUrl = new URL(`${LRCLIB_BASE}/search`)
      searchUrl.searchParams.set('q', `${cleanName} ${primaryArtist}`.trim())
      const searchRes = await safeFetchLrclib(searchUrl.toString(), req.signal)
      if (searchRes && searchRes.ok) {
        const list = await searchRes.json()
        if (Array.isArray(list) && list.length > 0) {
          const match = (list as Record<string, unknown>[]).find(
            (item) => item.plainLyrics || item.syncedLyrics
          )
          if (match) {
            return match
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

  serverLyricsCache.set(cacheKey, {
    data: result,
    timestamp: Date.now(),
  })

  return NextResponse.json({ success: true, lyrics: result })
}
