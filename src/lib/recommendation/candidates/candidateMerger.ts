import type { Song, UserPlaylist } from '../../../types'
import type { CandidateTrack } from '../types'
import { getCollaborativeCandidates } from './collaborativeFiltering'
import { getContentSimilarityCandidates } from './contentSimilarity'
import { getPlaylistCooccurrenceCandidates } from './playlistCooccurrence'
import { getTrendingPopularityCandidates } from './trendingPopularity'
import { getSequentialNextTrackCandidates } from './sequentialNextTrack'

export interface CandidateGenerationPayload {
  userId: string | null
  userSongs: Song[]
  likedSongs: Song[]
  recentSongs: Song[]
  playlists: UserPlaylist[]
  topArtists: string[]
  tasteVector?: number[]
  language?: string
}

export interface CandidateMergeResult {
  candidates: CandidateTrack[]
  counts: {
    collaborative: number
    content: number
    playlist: number
    trending: number
    sequential: number
    totalUnique: number
  }
}

/**
 * Runs all 5 candidate generation sources in parallel, merges and deduplicates results,
 * preserves source scores for ranking, and caps the pool at ~3,000 unique candidates.
 */
export async function generateAndMergeCandidates(
  payload: CandidateGenerationPayload,
  maxCandidates = 3000
): Promise<CandidateMergeResult> {
  const lang = payload.language || 'all'
  const lastPlayed = payload.recentSongs[0] || null

  // Run all 5 sources concurrently
  const [collabRes, contentRes, playlistRes, trendingRes, seqRes] = await Promise.allSettled([
    getCollaborativeCandidates(payload.userSongs, payload.topArtists, lang, 1000, payload.tasteVector),
    getContentSimilarityCandidates(payload.recentSongs, lang, 800),
    getPlaylistCooccurrenceCandidates(payload.likedSongs, payload.playlists, lang, 500),
    getTrendingPopularityCandidates(lang, 300),
    getSequentialNextTrackCandidates(lastPlayed, payload.recentSongs, lang, 200),
  ])

  const collabHits = collabRes.status === 'fulfilled' ? collabRes.value : []
  const contentHits = contentRes.status === 'fulfilled' ? contentRes.value : []
  const playlistHits = playlistRes.status === 'fulfilled' ? playlistRes.value : []
  const trendingHits = trendingRes.status === 'fulfilled' ? trendingRes.value : []
  const seqHits = seqRes.status === 'fulfilled' ? seqRes.value : []

  const mergedMap = new Map<string, CandidateTrack>()

  const getOrCreate = (song: Song): CandidateTrack => {
    let candidate = mergedMap.get(song.id)
    if (!candidate) {
      candidate = {
        trackId: song.id,
        song,
        collaborativeScore: 0,
        contentScore: 0,
        playlistScore: 0,
        popularityScore: 0,
        sequentialScore: 0,
        sources: [],
      }
      mergedMap.set(song.id, candidate)
    }
    return candidate
  }

  // 1. Collaborative
  collabHits.forEach((item) => {
    const c = getOrCreate(item.song)
    c.collaborativeScore = Math.max(c.collaborativeScore, item.collaborativeScore)
    if (!c.sources.includes('collaborative')) c.sources.push('collaborative')
  })

  // 2. Content
  contentHits.forEach((item) => {
    const c = getOrCreate(item.song)
    c.contentScore = Math.max(c.contentScore, item.contentScore)
    if (!c.sources.includes('content')) c.sources.push('content')
  })

  // 3. Playlist
  playlistHits.forEach((item) => {
    const c = getOrCreate(item.song)
    c.playlistScore = Math.max(c.playlistScore, item.playlistScore)
    if (!c.sources.includes('playlist')) c.sources.push('playlist')
  })

  // 4. Trending
  trendingHits.forEach((item) => {
    const c = getOrCreate(item.song)
    c.popularityScore = Math.max(c.popularityScore, item.popularityScore)
    if (!c.sources.includes('trending')) c.sources.push('trending')
  })

  // 5. Sequential
  seqHits.forEach((item) => {
    const c = getOrCreate(item.song)
    c.sequentialScore = Math.max(c.sequentialScore, item.sequentialScore)
    if (!c.sources.includes('sequential')) c.sources.push('sequential')
  })

  // Retain up to maxCandidates unique candidates
  const allCandidates = Array.from(mergedMap.values()).slice(0, maxCandidates)

  return {
    candidates: allCandidates,
    counts: {
      collaborative: collabHits.length,
      content: contentHits.length,
      playlist: playlistHits.length,
      trending: trendingHits.length,
      sequential: seqHits.length,
      totalUnique: allCandidates.length,
    },
  }
}
