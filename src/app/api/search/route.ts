import { NextResponse } from 'next/server'
import { executeHybridSearch } from '../../../lib/search/hybridSearchEngine'

const searchServerCache = new Map<string, { data: Record<string, unknown>; expiresAt: number }>()
const searchInFlight = new Map<string, Promise<Record<string, unknown>>>()
const MAX_SEARCH_CACHE_SIZE = 400

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const query = searchParams.get('q') || ''
  const userId = searchParams.get('user_id') || null
  const language = searchParams.get('language') || 'all'
  const limitParam = searchParams.get('limit')
  const limit = limitParam ? parseInt(limitParam, 10) : 20

  const trimmed = query.trim()
  if (!trimmed) {
    return NextResponse.json({
      success: true,
      query: '',
      top_result: null,
      songs: [],
      artists: [],
      albums: [],
      playlists: [],
      related_songs: [],
      results: [],
      total: 0,
    })
  }

  const cacheKey = `${trimmed.toLowerCase()}:${language}:${userId || 'anon'}:${limit}`
  const now = Date.now()
  const cached = searchServerCache.get(cacheKey)
  if (cached && cached.expiresAt > now) {
    return NextResponse.json(cached.data, {
      headers: {
        'Cache-Control': 'public, max-age=180, s-maxage=600, stale-while-revalidate=86400',
      },
    })
  }

  try {
    let searchPromise = searchInFlight.get(cacheKey)
    if (!searchPromise) {
      searchPromise = (async () => {
        const searchResponse = await executeHybridSearch({
          query: trimmed,
          userId,
          language,
          limit,
        })

        const payload = {
          success: true,
          query: searchResponse.query,
          top_result: searchResponse.top_result,
          songs: searchResponse.songs,
          artists: searchResponse.artists,
          albums: searchResponse.albums,
          playlists: searchResponse.playlists,
          related_songs: searchResponse.related_songs,
          results: searchResponse.results,
          ranked: searchResponse.ranked,
          total: searchResponse.total,
          metadata: searchResponse.metadata,
        }

        if (searchServerCache.size > MAX_SEARCH_CACHE_SIZE) {
          const keysToDelete = Array.from(searchServerCache.keys()).slice(0, 50)
          for (const k of keysToDelete) searchServerCache.delete(k)
        }
        searchServerCache.set(cacheKey, { data: payload, expiresAt: Date.now() + 5 * 60 * 1000 })
        return payload
      })().finally(() => {
        searchInFlight.delete(cacheKey)
      })

      searchInFlight.set(cacheKey, searchPromise)
    }

    const payload = await searchPromise

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'public, max-age=180, s-maxage=600, stale-while-revalidate=86400',
      },
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to execute hybrid search'
    return NextResponse.json(
      {
        success: false,
        error: message,
        query: trimmed,
        top_result: null,
        songs: [],
        artists: [],
        albums: [],
        playlists: [],
        related_songs: [],
        results: [],
        total: 0,
      },
      { status: 500 }
    )
  }
}
