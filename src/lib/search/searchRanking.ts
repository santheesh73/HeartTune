import type { HybridSearchCandidate, RankedSearchResult } from './types'
import { cosineSimilarity, generateTrackEmbedding } from '../recommendation/embeddings'

export interface SearchRankingOptions {
  userTasteVector?: number[]
  limit?: number
}

/**
 * Re-ranks hybrid search results using the formula:
 * final_score = 0.50 * query_relevance
 *             + 0.30 * collaborative_score
 *             + 0.20 * popularity
 * 
 * Query relevance dominates (ensuring search accuracy) while collaborative personalization
 * and popularity break ties and optimize user relevance.
 * Target: Top 20 results by default.
 */
export function rankSearchResults(
  candidates: HybridSearchCandidate[],
  options: SearchRankingOptions = {}
): RankedSearchResult[] {
  if (!candidates.length) return []

  const { userTasteVector, limit = 20 } = options

  const scored: RankedSearchResult[] = candidates.map((cand) => {
    // 1. Query relevance: blend lexical (70%) and semantic (30%)
    // If lexical is very strong (e.g. exact match), it dominates completely
    const lexical = cand.lexicalScore
    const semantic = cand.semanticScore
    const queryRelevance = Math.max(
      lexical,
      0.7 * lexical + 0.3 * semantic
    )

    // 2. Collaborative score: user_embedding · track_embedding if user vector is provided
    let collaborativeScore = 0.5 // Default neutral baseline
    if (userTasteVector && userTasteVector.length > 0) {
      const trackVec = generateTrackEmbedding(cand.song)
      collaborativeScore = cosineSimilarity(userTasteVector, trackVec)
    }

    // 3. Popularity score: normalized [0, 1]
    const popularity = cand.popularityScore || 0.5

    // 4. Multi-signal formula
    const finalScore =
      0.5 * queryRelevance + 0.3 * collaborativeScore + 0.2 * popularity

    return {
      song: cand.song,
      finalScore,
      queryRelevance,
      collaborativeScore,
      popularityScore: popularity,
      lexicalScore: lexical,
      semanticScore: semantic,
    }
  })

  // Sort by final score descending
  scored.sort((a, b) => b.finalScore - a.finalScore)

  return scored.slice(0, limit)
}
