import { lrclibProvider } from '../services/lyrics/providers/lrclibProvider'

export interface LyricsData {
  plainLyrics: string | null
  syncedLyrics: string | null
}

/**
 * Backward-compatible helper that resolves lyrics using the HeartTune Lyrics subsystem
 */
export async function getLyrics(
  trackName: string,
  artistName: string,
  albumName?: string,
  duration?: number
): Promise<LyricsData | null> {
  try {
    const result = await lrclibProvider.searchLyrics({
      id: `legacy-${trackName}-${artistName}`,
      name: trackName,
      artistName,
      albumName,
      duration,
    })

    if (!result) return null

    return {
      plainLyrics: result.plainLyrics || null,
      syncedLyrics: result.syncedLyricsRaw || null,
    }
  } catch (error) {
    console.error('[api/lyrics] Failed to fetch lyrics:', error)
    return null
  }
}
