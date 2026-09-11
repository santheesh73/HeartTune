import type { Song } from '../../types'
import {
  generateQueryEmbedding,
  generateTrackEmbedding,
  VectorIndex,
} from '../recommendation/embeddings'

export interface SemanticSearchResult {
  trackId: string
  song: Song
  semanticScore: number
}

/**
 * Executes Semantic Search over candidate pool:
 * 1. Embeds the user search query into the shared 32-dim vector space.
 * 2. Computes ANN vector similarity against track embeddings.
 * 3. Returns top candidates sorted by semantic similarity.
 * Target: Approximately top 1,000 candidates.
 */
export function searchSemanticCandidates(
  query: string,
  candidatePool: Song[],
  topK = 1000
): SemanticSearchResult[] {
  if (!query.trim() || !candidatePool.length) return []

  const queryVector = generateQueryEmbedding(query)
  const index = new VectorIndex<Song>()

  candidatePool.forEach((song) => {
    const trackVector = generateTrackEmbedding(song)
    index.add(song.id, trackVector, song)
  })

  const results = index.search(queryVector, topK)

  return results.map((r) => ({
    trackId: r.id,
    song: r.data,
    semanticScore: r.score,
  }))
}
