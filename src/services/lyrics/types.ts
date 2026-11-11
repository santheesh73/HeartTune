/**
 * Normalized lyrics data models and provider interfaces for HeartTune
 */

export interface LyricWord {
  id?: string
  text: string
  startMs: number // Word start time in milliseconds
  endMs: number // Word end time in milliseconds
}

export interface NormalizedLyricLine {
  id: string
  startMs: number // Start time in milliseconds (integer)
  endMs?: number // End time in milliseconds (optional)
  text: string
  words?: LyricWord[] // Word-level timestamps for real-time karaoke synchronization
}

export type LyricsLanguageMode = 'original' | 'tamil' | 'tanglish'
export type KaraokeMode = 'off' | 'word' | 'progressive'

export interface LyricsTranslationVariant {
  trackId: string
  lyricsHash: string
  mode: 'tamil' | 'tanglish'
  lines: NormalizedLyricLine[]
  plainLyrics?: string
  status: 'available' | 'failed'
  cachedAt: number
  error?: string
}

export interface NormalizedLyrics {
  trackId: string
  title: string
  artist: string
  album?: string
  duration?: number
  synced: boolean
  hasWordSync?: boolean // True if at least one line has genuine word-level timestamps
  lines: NormalizedLyricLine[]
  plainLyrics?: string
  syncedLyricsRaw?: string
  lyricsfileRaw?: string
  provider: string
  providerTrackId?: string | number
  cachedAt: number
  source: 'cache' | 'offline_download' | 'network'
  tamil?: LyricsTranslationVariant
  tanglish?: LyricsTranslationVariant
}

export interface LyricsTranslationRequest {
  trackId: string
  lyricsHash: string
  mode: 'tamil' | 'tanglish'
  lines: NormalizedLyricLine[]
  plainLyrics?: string
  title?: string
  artist?: string
}

export interface LyricsTranslationResponse {
  success: boolean
  mode: 'tamil' | 'tanglish'
  lines?: NormalizedLyricLine[]
  plainLyrics?: string
  error?: string
}

export interface TrackLyricsQuery {
  id: string
  name: string
  artistName: string
  albumName?: string
  duration?: number // in seconds
  isrc?: string
}

export interface LyricsProvider {
  readonly id: string
  readonly name: string
  searchLyrics(query: TrackLyricsQuery, signal?: AbortSignal): Promise<NormalizedLyrics | null>
}

export type LyricsDiagnosticEvent =
  | 'LYRICS_REQUEST'
  | 'LYRICS_CACHE_HIT'
  | 'LYRICS_CACHE_MISS'
  | 'LYRICS_PROVIDER_RESPONSE'
  | 'LYRICS_MATCH_RESULT'
  | 'LYRICS_PARSE_RESULT'
  | 'LYRICS_TRACK_CHANGED'
  | 'LYRICS_ACTIVE_LINE_CHANGED'
  | 'LYRICS_SEEK'
  | 'LYRICS_OFFLINE_FALLBACK'

export interface LyricsServiceState {
  currentTrackId: string | null
  lyrics: NormalizedLyrics | null
  loading: boolean
  error: string | null
  synced: boolean
}
