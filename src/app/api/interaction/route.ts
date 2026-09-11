import { NextResponse } from 'next/server'
import { recordInteraction, type InteractionEvent } from '../../../lib/interaction/interactionService'

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Partial<InteractionEvent>
    const { userId, trackId, eventType, song, context } = body

    if (!userId || !trackId || !eventType) {
      return NextResponse.json(
        { success: false, error: 'Missing required parameters (userId, trackId, eventType)' },
        { status: 400 }
      )
    }

    await recordInteraction({
      userId,
      trackId,
      eventType,
      song,
      context,
      timestamp: Date.now(),
    })

    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to record interaction'
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    )
  }
}
