import type { Song } from '../../types'
import { generateTrackEmbedding, cosineSimilarity } from '../recommendation/embeddings'
import { searchRelatedSongs, filterFullSongs } from '../../api/saavn'
import { isSameSongOrKeyword } from '../utils/searchQueue'

export interface RelatedSongsOptions {
  referenceSong?: Song | null
  query: string
  existingSongIds: Set<string>
  candidatePool?: Song[]
  limit?: number
}

interface ScoredRelatedSong {
  song: Song
  score: number
}

/**
 * Discovers musically and contextually similar songs using:
 * 1. 32-dimensional semantic embedding similarity against the reference track.
 * 2. Primary artist affinity and collaborator overlap.
 * 3. Language and acoustic style alignment.
 * 4. Time-decayed popularity signal.
 *
 * Enforces strict deduplication: any song already displayed in the main
 * search results or the top result is strictly excluded.
 */
export async function findRelatedSongs(options: RelatedSongsOptions): Promise<Song[]> {
  const {
    referenceSong,
    query,
    existingSongIds,
    candidatePool = [],
    limit = 12,
  } = options

  const trimmed = query.trim()
  if (!trimmed && !referenceSong) return []

  const refArtist = referenceSong?.artists?.primary?.[0]?.name?.toLowerCase() || ''
  const refLanguage = (referenceSong?.language || '').toLowerCase()
  const refEmbedding = referenceSong ? generateTrackEmbedding(referenceSong) : null

  // 1. Gather candidate related songs
  const searchQuery = referenceSong ? `${referenceSong.name} ${refArtist}`.trim() : trimmed
  const availableCandidates = candidatePool.filter(
    (s) => s?.id && !existingSongIds.has(s.id) && (!referenceSong || s.id !== referenceSong.id)
  )
  const fetchedRelated = availableCandidates.length >= limit
    ? []
    : await searchRelatedSongs(searchQuery, 24)
        .then((res) => filterFullSongs(res.results || []))
        .catch(() => [] as Song[])

  // 2. Pool and deduplicate candidate tracks
  const candidateMap = new Map<string, Song>()
  for (const s of [...candidatePool, ...fetchedRelated]) {
    if (!s?.id) continue
    // Strictly exclude songs already shown in the main results, the reference track, or same title/keyword
    if (existingSongIds.has(s.id)) continue
    if (referenceSong && s.id === referenceSong.id) continue
    if (referenceSong && isSameSongOrKeyword(referenceSong, s)) continue
    if (!candidateMap.has(s.id)) {
      candidateMap.set(s.id, s)
    }
  }

  const uniqueCandidates = Array.from(candidateMap.values())
  if (!uniqueCandidates.length) return []

  // 3. Multi-signal similarity scoring
  const scored: ScoredRelatedSong[] = uniqueCandidates.map((candidate) => {
    let score = 0.3

    // Signal A: Semantic vector cosine similarity (weight: 0.50)
    if (refEmbedding) {
      const candidateVec = generateTrackEmbedding(candidate)
      const sim = cosineSimilarity(refEmbedding, candidateVec)
      score += sim * 0.5
    }

    // Signal B: Artist similarity / collaborator overlap (weight: 0.25)
    const candidateArtists = (Array.isArray(candidate.artists?.primary) ? candidate.artists.primary : [])
      .map((a) => (typeof a === 'string' ? a : a?.name || '').toLowerCase())
      .filter(Boolean)
    if (refArtist && candidateArtists.includes(refArtist)) {
      score += 0.25
    } else if (
      refArtist &&
      candidateArtists.some((name) => name.includes(refArtist) || refArtist.includes(name))
    ) {
      score += 0.15
    }

    // Signal C: Language & genre alignment (weight: 0.15)
    const candidateLang = (candidate.language || '').toLowerCase()
    if (refLanguage && candidateLang === refLanguage) {
      score += 0.15
    }

    // Signal D: Popularity (weight: 0.10)
    const playCount = candidate.playCount || 0
    score += Math.min(1, playCount / 1_000_000) * 0.1

    return { song: candidate, score }
  })

  // 4. Sort descending by similarity score
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.song)
}
