import { NextResponse } from 'next/server'
import { generateHomeFeed } from '../../../services/recommendationService'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const userId = searchParams.get('user_id') || null
  const language = searchParams.get('language') || 'all'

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
