import { NextResponse } from 'next/server'
import { executeHybridSearch } from '../../../lib/search/hybridSearchEngine'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const query = searchParams.get('q') || ''
  const userId = searchParams.get('user_id') || null
  const language = searchParams.get('language') || 'all'
  const limitParam = searchParams.get('limit')
  const limit = limitParam ? parseInt(limitParam, 10) : 20

  if (!query.trim()) {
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

  try {
    const searchResponse = await executeHybridSearch({
      query,
      userId,
      language,
      limit,
    })

    return NextResponse.json({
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
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to execute hybrid search'
    return NextResponse.json(
      {
        success: false,
        error: message,
        query,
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
