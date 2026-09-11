import type { Song, Album, Artist, Playlist, UserPlaylist } from '../../types'

export interface LexicalScoreBreakdown {
  exactMatchScore: number
  prefixMatchScore: number
  tokenOverlapScore: number
  fuzzyMatchScore: number
  fieldWeights: {
    title: number
    artist: number
    album: number
    genre: number
    lyrics: number
  }
  totalLexicalScore: number
}

export interface HybridSearchCandidate {
  trackId: string
  song: Song
  lexicalScore: number
  semanticScore: number
  collaborativeScore: number
  popularityScore: number
  lexicalBreakdown?: LexicalScoreBreakdown
}

export interface RankedSearchResult {
  song: Song
  finalScore: number
  queryRelevance: number
  collaborativeScore: number
  popularityScore: number
  lexicalScore: number
  semanticScore: number
}

export type TopResultType = 'song' | 'artist' | 'album' | 'playlist'

export interface TopResult {
  type: TopResultType
  id: string
  title: string
  subtitle: string
  imageUrl: string
  song?: Song
  album?: Album
  artist?: Artist
  playlist?: Playlist | UserPlaylist
  relevanceScore?: number
  confidence?: number
  reason?: string
  item?: Song | Album | Artist | Playlist | UserPlaylist
}

export interface HybridSearchResponse {
  query?: string
  top_result?: TopResult | null
  songs: Song[]
  artists: Artist[]
  albums: Album[]
  playlists: (Playlist | UserPlaylist)[]
  related_songs: Song[]
  results: Song[]
  ranked: RankedSearchResult[]
  total: number
  metadata: {
    query: string
    lexicalCandidates: number
    semanticCandidates: number
    totalMerged: number
    durationMs: number
  }
}
