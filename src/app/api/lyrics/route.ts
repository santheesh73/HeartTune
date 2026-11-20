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
 * Resilient fetch from LRCLIB with 4.5s timeout and backoff retries for 429 / 503 errors.
 */
async function safeFetchLrclib(
  url: string,
  signal?: AbortSignal,
  maxRetries = 1
): Promise<Response | null> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) return null

    const timeoutCtrl = new AbortController()
    const timer = setTimeout(() => timeoutCtrl.abort(), 4500)
    const onAbort = () => timeoutCtrl.abort()
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }

    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
        },
        signal: timeoutCtrl.signal,
      })
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)

      if (res.status === 429 || res.status === 503) {
        if (attempt < maxRetries && !signal?.aborted) {
          const retryHeader = Number(res.headers.get('retry-after')) || 1
          const delay = Math.min(retryHeader * 400, 1000)
          await new Promise((resolve) => setTimeout(resolve, delay))
          continue
        }
        return null
      }

      return res
    } catch {
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      if (signal?.aborted) return null
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, 300))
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
    const timeoutCtrl = new AbortController()
    const timer = setTimeout(() => timeoutCtrl.abort(), 4000)
    const onAbort = () => timeoutCtrl.abort()
    if (signal) signal.addEventListener('abort', onAbort, { once: true })

    const res = await fetch(ovhUrl, {
      headers: { Accept: 'application/json' },
      signal: timeoutCtrl.signal,
    })
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)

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

/**
 * High-precision candidate ranking algorithm.
 * Evaluates candidate synced status, duration alignment, artist tokens, and clean title.
 */
function rankCandidates(
  candidates: Record<string, unknown>[],
  target: {
    cleanName: string
    titleVariants: string[]
    artistTokens: string[]
    album: string
    duration?: number
  }
): Record<string, unknown> | null {
  const withLyrics = candidates.filter((item) => hasLyrics(item))
  if (withLyrics.length === 0) return null

  const scored = withLyrics.map((cand) => {
    let score = 0
    const candTitle = String(cand.trackName || cand.name || '').toLowerCase()
    const candArtist = String(cand.artistName || '').toLowerCase()
    const candAlbum = String(cand.albumName || '').toLowerCase()
    const isSynced = Boolean(cand.syncedLyrics && String(cand.syncedLyrics).trim().length > 0)
    const candDuration = typeof cand.duration === 'number' ? cand.duration : undefined

    // 1. Heavy preference for synchronized lyrics (+40)
    if (isSynced) {
      score += 40
    }

    // 2. Exact or clean title match
    const cleanCandTitle = cleanSoundtrackTags(cleanFeaturingArtists(candTitle)).toLowerCase()
    if (target.cleanName.toLowerCase() === cleanCandTitle) {
      score += 40
    } else if (
      target.titleVariants.some(
        (v) =>
          cleanCandTitle === v.toLowerCase() ||
          cleanCandTitle.startsWith(v.toLowerCase()) ||
          v.toLowerCase().startsWith(cleanCandTitle)
      )
    ) {
      score += 30
    } else {
      score += 10
    }

    // 3. Duration alignment (CRITICAL for accurate synchronized lyrics)
    if (target.duration && candDuration && candDuration > 0) {
      const diff = Math.abs(target.duration - candDuration)
      if (diff <= 2) {
        score += 35 // Exact duration match
      } else if (diff <= 5) {
        score += 25 // Very close duration
      } else if (diff <= 10) {
        score += 10
      } else if (diff > 25) {
        score -= 40 // Major difference (clip, teaser, or extended live cut)
      }
    }

    // 4. Artist matching (handles multi-artist credits like "Vijay, Anirudh Ravichander, Asal Kolaar")
    const artistMatched = target.artistTokens.some((tok) => {
      const t = tok.toLowerCase()
      return candArtist.includes(t) || t.includes(candArtist)
    })
    if (artistMatched) {
      score += 30
    } else {
      // Check individual words (e.g. "Anirudh", "Vijay", "Rahman", "Taylor", "Ed")
      const candWords = candArtist.split(/[\s/,&-]+/).filter((w) => w.length >= 3)
      const tokenWords = target.artistTokens.flatMap((t) =>
        t.toLowerCase().split(/[\s/,&-]+/).filter((w) => w.length >= 3)
      )
      const hasWordOverlap = candWords.some((cw) => tokenWords.includes(cw))
      if (hasWordOverlap) {
        score += 18
      }
    }

    // 5. Album / Movie matching
    if (target.album && candAlbum) {
      const alb = target.album.toLowerCase()
      if (candAlbum.includes(alb) || alb.includes(candAlbum)) {
        score += 20
      }
    }

    return { cand, score, isSynced }
  })

  scored.sort((a, b) => b.score - a.score)
  const best = scored[0]
  return best && best.score >= 40 ? best.cand : null
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const rawName = (
    searchParams.get('name') ||
    searchParams.get('song') ||
    searchParams.get('track') ||
    searchParams.get('trackName') ||
    ''
  ).trim()
  const rawArtist = (
    searchParams.get('artist') ||
    searchParams.get('artistName') ||
    searchParams.get('artists') ||
    ''
  ).trim()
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
      const candidateMap = new Map<string, Record<string, unknown>>()

      const addCandidatesFromList = (list: unknown) => {
        if (!Array.isArray(list)) return
        for (const item of list as Record<string, unknown>[]) {
          if (!hasLyrics(item)) continue
          const key = String(item.id || `${item.trackName}:${item.artistName}:${item.duration}`)
          if (!candidateMap.has(key)) {
            candidateMap.set(key, item)
          }
        }
      }

      // Step A: Search LRCLIB with clean name + primary artist (Most accurate on LRCLIB!)
      if (primaryArtist) {
        const u1 = new URL(`${LRCLIB_BASE}/search`)
        u1.searchParams.set('q', `${cleanName} ${primaryArtist}`.trim())
        const res1 = await safeFetchLrclib(u1.toString(), req.signal)
        if (res1 && res1.ok) {
          addCandidatesFromList(await res1.json())
        }
      }

      // Step B: Search with movie/soundtrack name if present
      if (extractedMovie && extractedMovie.toLowerCase() !== cleanName.toLowerCase()) {
        const u2 = new URL(`${LRCLIB_BASE}/search`)
        u2.searchParams.set('q', `${cleanName} ${extractedMovie}`.trim())
        const res2 = await safeFetchLrclib(u2.toString(), req.signal)
        if (res2 && res2.ok) {
          addCandidatesFromList(await res2.json())
        }
      }

      // Step C: Search title variants
      for (const titleCandidate of titleVariants) {
        if (req.signal.aborted) break
        const currentList = Array.from(candidateMap.values())
        if (currentList.some((c) => Boolean(c.syncedLyrics))) {
          break
        }

        const u3 = new URL(`${LRCLIB_BASE}/search`)
        u3.searchParams.set('q', titleCandidate)
        const res3 = await safeFetchLrclib(u3.toString(), req.signal)
        if (res3 && res3.ok) {
          addCandidatesFromList(await res3.json())
        }
      }

      // Rank and pick the best candidate
      const candidates = Array.from(candidateMap.values())
      if (candidates.length > 0) {
        const bestRanked = rankCandidates(candidates, {
          cleanName,
          titleVariants,
          artistTokens,
          album,
          duration,
        })
        if (bestRanked) {
          return bestRanked
        }
      }

      // Step D: Exact /get endpoint with primary artist & clean title
      if (primaryArtist) {
        for (const titleCandidate of [cleanName, subTitle]) {
          if (req.signal.aborted) break

          // Try with duration first
          if (duration && duration > 0) {
            const getUrl = new URL(`${LRCLIB_BASE}/get`)
            getUrl.searchParams.set('track_name', titleCandidate)
            getUrl.searchParams.set('artist_name', primaryArtist)
            if (album) getUrl.searchParams.set('album_name', album)
            getUrl.searchParams.set('duration', Math.round(duration).toString())

            const res = await safeFetchLrclib(getUrl.toString(), req.signal)
            if (res && res.ok) {
              const data = (await res.json()) as Record<string, unknown>
              if (hasLyrics(data)) return data
            }
          }

          // Try without duration
          const getUrlNoDur = new URL(`${LRCLIB_BASE}/get`)
          getUrlNoDur.searchParams.set('track_name', titleCandidate)
          getUrlNoDur.searchParams.set('artist_name', primaryArtist)
          const resNoDur = await safeFetchLrclib(getUrlNoDur.toString(), req.signal)
          if (resNoDur && resNoDur.ok) {
            const data = (await resNoDur.json()) as Record<string, unknown>
            if (hasLyrics(data)) return data
          }
        }
      }

      // Step E: Fallback to Lyrics.ovh for plain lyrics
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
