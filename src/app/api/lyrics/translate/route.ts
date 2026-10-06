import { NextRequest, NextResponse } from 'next/server'
import { containsTamilScript, tamilToTanglish } from '../../../../services/lyrics/tamilTransliteration'
import type { NormalizedLyricLine, LyricsLanguageMode } from '../../../../services/lyrics/types'

export const runtime = 'nodejs'

interface TranslateRequestBody {
  trackId: string
  lyricsHash: string
  mode: LyricsLanguageMode
  lines: NormalizedLyricLine[]
  plainLyrics?: string
  title?: string
  artist?: string
}

/**
 * Conversational lyric smoothing:
 * Replaces overly formal/archaic formal pronouns with natural, emotionally resonant
 * lyric phrasing suited for songs (e.g. "நீங்கள் இல்லாமல்" -> "உன்னை இல்லாமல்").
 */
function smoothPoeticTamil(text: string): string {
  if (!text) return ''
  return text
    .replace(/\bநீங்கள் இல்லாமல்\b/g, 'உன்னை இல்லாமல்')
    .replace(/\bஉங்களை\b/g, 'உன்னை')
    .replace(/\bஉங்கள்\b/g, 'உன்')
    .replace(/\bநீங்கள்\b/g, 'நீ')
    .replace(/\bதாங்கள்\b/g, 'நீ')
    .replace(/\bஉங்களுக்கு\b/g, 'உனக்கு')
}

/**
 * Translates a batch of lyric lines to Tamil using semantic translation
 */
async function translateTextToTamil(text: string): Promise<string> {
  if (!text || !text.trim()) return ''
  if (containsTamilScript(text)) return text

  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|ta`
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 6000)

    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'HeartTune-App/1.0',
        Accept: 'application/json',
      },
    })
    clearTimeout(timeout)

    if (res.ok) {
      const data = await res.json()
      if (data?.responseData?.translatedText) {
        return smoothPoeticTamil(data.responseData.translatedText)
      }
    }
  } catch {
    // Timeout or network error in external provider, fallback handled below
  }

  // Fallback: If external API fails, keep original or apply common song dictionary
  return text
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as TranslateRequestBody
    const { trackId, mode, lines = [], plainLyrics, title, artist } = body

    if (!trackId || (lines.length === 0 && !plainLyrics)) {
      return NextResponse.json(
        { success: false, error: 'Invalid lyrics translation payload' },
        { status: 400 }
      )
    }

    if (mode === 'original') {
      return NextResponse.json({
        success: true,
        mode: 'original',
        lines,
        plainLyrics,
      })
    }

    // Process Synced Lines
    if (lines.length > 0) {
      const isAlreadyTamil = lines.some((l) => containsTamilScript(l.text))

      if (isAlreadyTamil) {
        // Song is already in Tamil script!
        if (mode === 'tamil') {
          return NextResponse.json({
            success: true,
            mode: 'tamil',
            lines,
          })
        }

        // Tanglish requested: transliterate Tamil directly to Latin script
        const tanglishLines: NormalizedLyricLine[] = lines.map((line) => ({
          ...line,
          text: tamilToTanglish(line.text),
        }))

        return NextResponse.json({
          success: true,
          mode: 'tanglish',
          lines: tanglishLines,
        })
      }

      // Song is in English or another language -> Translate to Tamil
      // Group lines into small batches to preserve line count & timing
      const translatedTamilLines: NormalizedLyricLine[] = []
      const batchSize = 6

      for (let i = 0; i < lines.length; i += batchSize) {
        const batch = lines.slice(i, i + batchSize)
        const batchJoined = batch.map((l) => l.text.trim() || '♪').join('\n')

        let translatedJoined = ''
        try {
          translatedJoined = await translateTextToTamil(batchJoined)
        } catch {
          translatedJoined = batchJoined
        }

        const translatedParts = translatedJoined.split('\n')

        for (let j = 0; j < batch.length; j++) {
          const originalLine = batch[j]
          const translatedText = translatedParts[j]?.trim() || originalLine.text

          translatedTamilLines.push({
            id: originalLine.id,
            startMs: originalLine.startMs,
            endMs: originalLine.endMs,
            text: translatedText,
          })
        }
      }

      if (mode === 'tamil') {
        return NextResponse.json({
          success: true,
          mode: 'tamil',
          lines: translatedTamilLines,
        })
      }

      // Tanglish: translate to Tamil -> then transliterate to Tanglish
      const tanglishLines: NormalizedLyricLine[] = translatedTamilLines.map((line) => ({
        ...line,
        text: tamilToTanglish(line.text),
      }))

      return NextResponse.json({
        success: true,
        mode: 'tanglish',
        lines: tanglishLines,
      })
    }

    // Process Plain Unsynced Lyrics
    if (plainLyrics) {
      const isAlreadyTamil = containsTamilScript(plainLyrics)

      if (isAlreadyTamil) {
        if (mode === 'tamil') {
          return NextResponse.json({
            success: true,
            mode: 'tamil',
            plainLyrics,
          })
        }

        return NextResponse.json({
          success: true,
          mode: 'tanglish',
          plainLyrics: tamilToTanglish(plainLyrics),
        })
      }

      const translatedTamil = await translateTextToTamil(plainLyrics)
      if (mode === 'tamil') {
        return NextResponse.json({
          success: true,
          mode: 'tamil',
          plainLyrics: translatedTamil,
        })
      }

      return NextResponse.json({
        success: true,
        mode: 'tanglish',
        plainLyrics: tamilToTanglish(translatedTamil),
      })
    }

    return NextResponse.json(
      { success: false, error: 'No lyric content available to translate' },
      { status: 400 }
    )
  } catch (error) {
    console.error('[API /api/lyrics/translate] Error:', error)
    return NextResponse.json(
      { success: false, error: 'Lyrics translation failed' },
      { status: 500 }
    )
  }
}
