import type { Song } from '../../types'

export type CandidateSource =
  | 'collaborative'
  | 'content'
  | 'playlist'
  | 'trending'
  | 'sequential'

export interface CandidateTrack {
  trackId: string
  song: Song
  collaborativeScore: number
  contentScore: number
  playlistScore: number
  popularityScore: number
  sequentialScore: number
  sources: CandidateSource[]
}

export type TimeOfDayContext = 'morning' | 'afternoon' | 'evening' | 'night'
export type DeviceContext = 'mobile' | 'desktop'

export interface UserListeningContext {
  timeOfDay: TimeOfDayContext
  device: DeviceContext
  languagePreference?: string
}

export interface CandidateGenerationOptions {
  userId: string | null
  language?: string
  context?: UserListeningContext
  limit?: number
}

export interface ScoredRecommendation {
  song: Song
  finalScore: number
  breakdown: {
    collaborativeScore: number
    contentSimilarity: number
    popularityScore: number
    recencyBoost: number
    contextScore: number
    alreadyListenedPenalty: number
    diversityPenalty: number
    explorationBoost: number
  }
}

export interface RecommendationResult {
  tracks: Song[]
  scored: ScoredRecommendation[]
  metrics: {
    totalCandidates: number
    collaborativeCandidates: number
    contentCandidates: number
    playlistCandidates: number
    trendingCandidates: number
    sequentialCandidates: number
    generationDurationMs: number
    rankingDurationMs: number
    isColdStart: boolean
  }
}

export interface UserTasteProfile {
  userId: string
  vector: number[] // 32-dimensional taste embedding
  topArtists: Map<string, number>
  topGenres: Map<string, number>
  topLanguages: Map<string, number>
  recentTrackIds: string[]
  skippedTrackIds: Set<string>
  completedTrackIds: Set<string>
  savedTrackIds: Set<string>
  repeatPlayCounts: Map<string, number>
  lastInteractionAt: number
}
