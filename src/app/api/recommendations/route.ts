import { NextResponse } from 'next/server'
import { getRecommendations, inferUserContext } from '../../../lib/recommendation/engine'
import { generateHomeFeed } from '../../../services/recommendationService'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const userId = searchParams.get('user_id') || null
  const language = searchParams.get('language') || 'all'
  const feed = searchParams.get('feed')
  const limitParam = searchParams.get('limit')
  const limit = limitParam ? parseInt(limitParam, 10) : 30

  if (feed === 'home') {
    try {
      const sections = await generateHomeFeed(userId, language)
      return NextResponse.json({
        success: true,
        sections,
      })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to generate home feed'
      return NextResponse.json(
        {
          success: false,
          error: message,
          sections: [],
        },
        { status: 500 }
      )
    }
  }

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
