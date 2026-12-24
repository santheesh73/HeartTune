import type { Song, UserPlaylist } from '../../types'
import type {
  CandidateGenerationOptions,
  RecommendationResult,
  UserListeningContext,
  TimeOfDayContext,
  DeviceContext,
} from './types'
import { generateAndMergeCandidates } from './candidates/candidateMerger'
import { rankCandidates } from './ranking/recommenderRanking'
import {
  filterAndSelectCanonicalCandidates,
  deduplicateRecommendations,
  getRecentRecommendedCanonicalKeys,
  recordRecommendedSongKeys,
} from './deduplication/duplicateFilter'
import { getLikedSongs } from '../../services/likedSongsService'
import { getRecentlyPlayed } from '../../services/recentlyPlayedService'
import { getUserPlaylists } from '../../services/playlistService'
import { getDownloads } from '../../services/downloadService'
import { getAvoidedTrackIds, getUserTasteState } from '../interaction/interactionService'

/**
 * Infers the user's current context based on server/local time and user agent.
 */
export function inferUserContext(userAgent = ''): UserListeningContext {
  const hour = new Date().getHours()
  let timeOfDay: TimeOfDayContext = 'morning'
  if (hour >= 12 && hour < 17) timeOfDay = 'afternoon'
  else if (hour >= 17 && hour < 22) timeOfDay = 'evening'
  else if (hour >= 22 || hour < 6) timeOfDay = 'night'

  const isMobile = /mobile|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(
    userAgent
  )
  const device: DeviceContext = isMobile ? 'mobile' : 'desktop'

  return { timeOfDay, device }
}

/**
 * Executes the complete Two-Stage Recommendation Engine funnel:
 * 1. Stage 1: Parallel Candidate Generation (Collaborative, Content, Playlist, Trending, Sequential) & Merging.
 * 2. Stage 1.5: Duplicate Detection, Alternate Version Filtering, & Canonical Original Selection.
 * 3. Stage 2: Multi-Signal Ranking (Collaborative, Content, Popularity, Recency, Context, Already-Listened Penalty, Diversity Penalty, Exploration).
 * 4. Session-Level Deduplication & Cross-Recommendation History Tracking.
 */
export async function getRecommendations(
  options: CandidateGenerationOptions
): Promise<RecommendationResult> {
  const startGen = Date.now()
  const userId = options.userId
  const language = options.language || 'all'
  const limit = options.limit || 35
  const context = options.context || inferUserContext()

  let userSongs: Song[] = []
  let likedSongs: Song[] = []
  let recentSongs: Song[] = []
  let playlists: UserPlaylist[] = []
  let topArtists: string[] = []
  let isColdStart = true
  const taste = userId ? getUserTasteState(userId) : null

  if (userId) {
    try {
      const [recents, likes, userPlaylists, downloads] = await Promise.all([
        getRecentlyPlayed(userId, 50).catch(() => []),
        getLikedSongs(userId).catch(() => []),
        getUserPlaylists(userId).catch(() => []),
        getDownloads(userId).catch(() => []),
      ])

      recentSongs = recents.map((r) => r.song).filter(Boolean)
      likedSongs = likes
      playlists = userPlaylists

      // Collect all interactions to identify top artists
      const artistMap = new Map<string, number>()
      const tallyArtist = (songs: Song[], weight: number) => {
        songs.forEach((s) => {
          const name = s?.artists?.primary?.[0]?.name
          if (name) {
            artistMap.set(name, (artistMap.get(name) || 0) + weight)
          }
        })
      }

      tallyArtist(likedSongs, 5)
      tallyArtist(recentSongs, 3)
      downloads.forEach((d) => {
        if (d.artist_name) {
          artistMap.set(d.artist_name, (artistMap.get(d.artist_name) || 0) + 4)
        }
      })

      Object.entries(taste?.topArtists || {}).forEach(([artist, score]) => {
        if (score > 0) artistMap.set(artist, (artistMap.get(artist) || 0) + score)
      })

      topArtists = Array.from(artistMap.entries())
        .sort((a, b) => b[1] - a[1])
        .map((e) => e[0])
        .slice(0, 10)

      userSongs = [...likedSongs, ...recentSongs]
      isColdStart = userSongs.length < 3
    } catch {
      isColdStart = true
    }
  }

  // STAGE 1: Parallel Candidate Generation and Merging
  const mergeResult = await generateAndMergeCandidates(
    {
      userId,
      userSongs,
      likedSongs,
      recentSongs,
      playlists,
      topArtists,
      tasteVector: taste?.vector,
      language,
    },
    3000
  )

  const generationDurationMs = Date.now() - startGen

  // STAGE 1.5: Duplicate Detection, Alternate Version Filtering & Canonical Original Selection
  const recentlyRecommendedKeys = getRecentRecommendedCanonicalKeys(userId)
  const avoidedTrackIds = getAvoidedTrackIds(taste)
  const canonicalCandidates = filterAndSelectCanonicalCandidates(
    mergeResult.candidates.filter((c) => !avoidedTrackIds.has(c.trackId)),
    {
      userId,
      recentlyPlayedSongIds: recentSongs.map((s) => s.id),
      recentlyRecommendedKeys,
    }
  )

  // STAGE 2: Recommendation Ranking
  const startRank = Date.now()
  const scored = rankCandidates(canonicalCandidates, {
    context,
    recentlyPlayedSongIds: recentSongs.map((s) => s.id),
    likedSongIds: new Set(likedSongs.map((s) => s.id)),
    isColdStart,
    limit,
  })
  const rankingDurationMs = Date.now() - startRank

  // Session-Level Deduplication on Final Ranked Tracks
  const rawRankedTracks = scored.map((s) => s.song)
  const finalTracks = deduplicateRecommendations(rawRankedTracks)
  const finalTrackIds = new Set(finalTracks.map((t) => t.id))
  const finalScored = scored.filter((s) => finalTrackIds.has(s.song.id))

  // Cross-Recommendation History: Record served recommendations
  if (userId && finalTracks.length > 0) {
    recordRecommendedSongKeys(userId, finalTracks)
  }

  return {
    tracks: finalTracks,
    scored: finalScored,
    metrics: {
      totalCandidates: mergeResult.counts.totalUnique,
      collaborativeCandidates: mergeResult.counts.collaborative,
      contentCandidates: mergeResult.counts.content,
      playlistCandidates: mergeResult.counts.playlist,
      trendingCandidates: mergeResult.counts.trending,
      sequentialCandidates: mergeResult.counts.sequential,
      generationDurationMs,
      rankingDurationMs,
      isColdStart,
    },
  }
}
