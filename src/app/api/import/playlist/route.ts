import { NextResponse } from 'next/server'
import { detectPlaylistProvider } from '../../../../services/import/providerDetector'
import { getAdapterForProvider } from '../../../../services/import/adapters'
import { Redis } from '@upstash/redis'
import type { ExternalPlaylist } from '../../../../types/import'

const CACHE_TTL_SECONDS = 3600 // 1 hour cache for external playlists

let redisClient: Redis | null | undefined

function getRedis(): Redis | null {
  if (redisClient !== undefined) return redisClient
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  redisClient = url && token ? new Redis({ url, token }) : null
  return redisClient
}

// In-flight request deduplication map to prevent request storms
const inFlightRequests = new Map<string, Promise<ExternalPlaylist>>()

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const inputUrl = String(body.url || '').trim()

    if (!inputUrl) {
      return NextResponse.json(
        { success: false, error: 'Please provide a playlist URL.' },
        { status: 400 }
      )
    }

    const detected = detectPlaylistProvider(inputUrl)
    if (!detected) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Unsupported playlist URL. Please provide a valid Spotify, YouTube, or YouTube Music playlist link.',
        },
        { status: 400 }
      )
    }

    const adapter = getAdapterForProvider(detected.provider)
    if (!adapter) {
      return NextResponse.json(
        {
          success: false,
          error: `Provider '${detected.provider}' is not currently supported.`,
        },
        { status: 400 }
      )
    }

    const cacheKey = `hearttune:import:${detected.provider}:${detected.playlistId}`
    const redis = getRedis()

    // 1. Check Redis cache
    if (redis) {
      try {
        const cached = await redis.get<ExternalPlaylist>(cacheKey)
        if (cached && cached.tracks && cached.tracks.length > 0) {
          return NextResponse.json({
            success: true,
            cached: true,
            playlist: cached,
          })
        }
      } catch {
        // Cache read failure is non-fatal
      }
    }

    // 2. Request deduplication for simultaneous in-flight requests
    let fetchPromise = inFlightRequests.get(cacheKey)
    if (!fetchPromise) {
      fetchPromise = adapter
        .fetchPlaylist(detected.playlistId)
        .finally(() => {
          inFlightRequests.delete(cacheKey)
        })
      inFlightRequests.set(cacheKey, fetchPromise)
    }

    const playlist = await fetchPromise

    // 3. Cache result in Redis
    if (redis && playlist && playlist.tracks.length > 0) {
      try {
        await redis.set(cacheKey, playlist, { ex: CACHE_TTL_SECONDS })
      } catch {
        // Cache write failure is non-fatal
      }
    }

    return NextResponse.json({
      success: true,
      playlist,
    })
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Failed to fetch external playlist.'
    const isNotFound = /not exist|private|not be found/i.test(message)

    return NextResponse.json(
      {
        success: false,
        error: message,
      },
      { status: isNotFound ? 404 : 500 }
    )
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const url = searchParams.get('url') || searchParams.get('text') || ''

  return POST(
    new Request(request.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
  )
}
