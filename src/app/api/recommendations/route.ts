import { NextResponse } from 'next/server'
import { getRecommendations, inferUserContext } from '../../../lib/recommendation/engine'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const userId = searchParams.get('user_id') || null
  const language = searchParams.get('language') || 'all'
  const limitParam = searchParams.get('limit')
  const limit = limitParam ? parseInt(limitParam, 10) : 30

  const userAgent = request.headers.get('user-agent') || ''
  const context = inferUserContext(userAgent)

  try {
    const result = await getRecommendations({
      userId,
      language,
      limit,
      context,
    })

    return NextResponse.json({
      success: true,
      recommendations: result.tracks,
      scored: result.scored,
      metrics: result.metrics,
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to generate recommendations'
    return NextResponse.json(
      {
        success: false,
        error: message,
        recommendations: [],
      },
      { status: 500 }
    )
  }
}
