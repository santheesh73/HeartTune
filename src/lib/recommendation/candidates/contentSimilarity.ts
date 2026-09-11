import type { Song } from '../../../types'
import {
  generateTrackEmbedding,
  generateUserTasteVector,
  VectorIndex,
} from '../embeddings'
import { searchSongs, filterFullSongs, searchRelatedSongs } from '../../../api/saavn'

export interface ContentSimilarityCandidate {
  trackId: string
  song: Song
  contentScore: number
}

/**
 * Generates content-based / audio similarity candidates based on the user's last 10–20 played tracks.
 * Computes an aggregate representation of recent listening taste and retrieves similar tracks.
 * Target: Top 800 candidates.
 */
export async function getContentSimilarityCandidates(
  recentTracks: Song[],
  language = 'all',
  targetCount = 800
): Promise<ContentSimilarityCandidate[]> {
  if (!recentTracks.length) {
    return []
  }

  // Focus on last 10–20 played tracks with exponential recency weighting
  const sample = recentTracks.slice(0, 20)
  const weights = sample.map((_, idx) => Math.exp(-0.08 * idx)) // Recent tracks receive higher weight
  const recentTasteVector = generateUserTasteVector(sample, weights)

  // Retrieve candidate tracks matching the genres/styles of the recent tracks
  const recentKeywords = new Set<string>()
  sample.slice(0, 5).forEach((song) => {
    const artist = song.artists?.primary?.[0]?.name
    if (artist) recentKeywords.add(artist)
    const album = song.album?.name
    if (album && album !== song.name) recentKeywords.add(album)
  })

  const queries = Array.from(recentKeywords).slice(0, 4)
  const fetchPromises = queries.map((term) =>
    searchRelatedSongs(`${term} ${language === 'all' ? '' : language}`.trim(), 40).catch(
      () => ({ results: [], total: 0 })
    )
  )

  const directPromises = queries.map((term) =>
    searchSongs(`${term} songs`, 1, 40).catch(() => ({ results: [], total: 0 }))
  )

  const responses = await Promise.all([...fetchPromises, ...directPromises])
  const pool = filterFullSongs(responses.flatMap((r) => r.results))

  // Deduplicate
  const uniquePool = Array.from(new Map(pool.map((s) => [s.id, s])).values())

  // Fast ANN Search against recentTasteVector
  const index = new VectorIndex<Song>()
  uniquePool.forEach((song) => {
    const trackVec = generateTrackEmbedding(song)
    index.add(song.id, trackVec, song)
  })

  const hits = index.search(recentTasteVector, targetCount)

  return hits.map((hit) => ({
    trackId: hit.id,
    song: hit.data,
    contentScore: hit.score,
  }))
}
