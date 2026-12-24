import type { Song } from '../../../types'
import {
  generateTrackEmbedding,
  generateUserTasteVector,
  normalizeVector,
  VectorIndex,
} from '../embeddings'
import { searchSongs, searchRelatedSongs, filterFullSongs } from '../../../api/saavn'

export interface CollaborativeCandidate {
  trackId: string
  song: Song
  collaborativeScore: number
}

/**
 * Generates taste-match candidates from this user's own listening (likes, recent plays and
 * learned interactions). It does not compare the user with other listeners.
 * Calculates user_embedding · track_embedding using vector similarity.
 * Target: Top 1000 candidates.
 */
export async function getCollaborativeCandidates(
  userSongs: Song[],
  topArtists: string[],
  language = 'all',
  targetCount = 1000,
  tasteVector?: number[]
): Promise<CollaborativeCandidate[]> {
  if (!userSongs.length && !topArtists.length) {
    return []
  }

  // 1. Build user taste embedding
  const songEmbedding = generateUserTasteVector(userSongs)
  const userEmbedding = tasteVector
    ? normalizeVector(songEmbedding.map((v, i) => v + tasteVector[i]))
    : songEmbedding

  // 2. Collect track pool from user's preferred artists and related queries
  const poolQueries = [
    ...topArtists.slice(0, 5).map((a) => `${a} hits`),
    ...topArtists.slice(0, 3).map((a) => `${a} ${language === 'all' ? '' : language}`.trim()),
    language === 'all' ? 'top hits' : `${language} top hits`,
  ].filter(Boolean)

  const poolPromises = poolQueries.map((q) =>
    searchSongs(q, 1, 50).catch(() => ({ results: [], total: 0 }))
  )

  const relatedPromises = topArtists.slice(0, 2).map((a) =>
    searchRelatedSongs(a, 50).catch(() => ({ results: [], total: 0 }))
  )

  const allResponses = await Promise.all([...poolPromises, ...relatedPromises])
  const candidateSongs = filterFullSongs(
    allResponses.flatMap((res) => res.results)
  )

  // Deduplicate candidate pool
  const uniquePool = Array.from(
    new Map(candidateSongs.map((s) => [s.id, s])).values()
  )

  // 3. Populate ANN Vector Index
  const index = new VectorIndex<Song>()
  uniquePool.forEach((song) => {
    const trackVec = generateTrackEmbedding(song)
    index.add(song.id, trackVec, song)
  })

  // 4. Perform vector search: user_embedding · track_embedding
  const hits = index.search(userEmbedding, targetCount)

  return hits.map((hit) => ({
    trackId: hit.id,
    song: hit.data,
    collaborativeScore: hit.score,
  }))
}
