import { NextResponse } from 'next/server'
import { executeSaavnFallback } from '../../../lib/saavnFallback'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const reqPath = searchParams.get('path') || ''

  if (!reqPath) {
    return NextResponse.json({ success: false, error: 'Missing path parameter' }, { status: 400 })
  }

  const result = await executeSaavnFallback(reqPath)
  if (!result.success) {
    return NextResponse.json({ success: false, error: result.error }, { status: 500 })
  }

  return NextResponse.json(result)
}
