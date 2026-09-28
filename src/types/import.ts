import type { Song } from './index'

export type PlaylistProvider = 'spotify' | 'youtube'

export interface DetectedProviderResult {
  provider: PlaylistProvider
  playlistId: string
  cleanUrl: string
  originalInput: string
}

export interface ExternalTrack {
  provider: PlaylistProvider
  externalId: string
  title: string
  artists: string[]
  album?: string
  durationMs?: number
  position: number
  thumbnailUrl?: string
}

export interface ExternalPlaylist {
  provider: PlaylistProvider
  externalId: string
  name: string
  description?: string
  imageUrl?: string
  ownerName?: string
  trackCount: number
  tracks: ExternalTrack[]
}

export type TrackMatchStatus = 'MATCHED' | 'AMBIGUOUS' | 'NOT_FOUND'

export interface MatchedTrackItem {
  externalTrack: ExternalTrack
  status: TrackMatchStatus
  selectedSong?: Song
  candidateSongs: Song[]
  matchScore: number
  reason?: string
}

export interface ImportSummary {
  total: number
  matched: number
  ambiguous: number
  unavailable: number
}
