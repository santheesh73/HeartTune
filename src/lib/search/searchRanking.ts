import type { HybridSearchCandidate, RankedSearchResult } from './types'
import { cosineSimilarity, generateTrackEmbedding } from '../recommendation/embeddings'

export interface SearchRankingOptions {
  userTasteVector?: number[]
  limit?: number
  query?: string
}

import { scoreSongCandidate } from './canonicalSongMatcher'

/**
 * Re-ranks hybrid search results using the formula:
 * If query is provided:
 * final_score = 0.50 * canonical_originality_score
 *             + 0.25 * query_relevance
 *             + 0.15 * collaborative_score
 *             + 0.10 * popularity
 * 
 * If query is not provided (backward compatibility):
 * final_score = 0.50 * query_relevance
 *             + 0.30 * collaborative_score
 *             + 0.20 * popularity
 * 
 * Canonical originality dominates (ensuring original/canonical recordings beat remixes/covers)
 * while query relevance, collaborative personalization, and popularity refine ranking.
 * Target: Top 20 results by default.
 */
export function rankSearchResults(
  candidates: HybridSearchCandidate[],
  options: SearchRankingOptions = {}
): RankedSearchResult[] {
  if (!candidates.length) return []

  const { userTasteVector, limit = 20, query } = options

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

    // 4. Multi-signal formula with canonical originality preference (Sections 20 & 22)
    let finalScore: number
    if (query && query.trim()) {
      const canonicalResult = scoreSongCandidate(cand.song, query)
      const canonicalScore = canonicalResult.totalScore
      finalScore =
        0.55 * canonicalScore +
        0.25 * queryRelevance +
        0.12 * collaborativeScore +
        0.08 * popularity
    } else {
      finalScore =
        0.5 * queryRelevance +
        0.3 * collaborativeScore +
        0.2 * popularity
    }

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

  // Sort deterministically by final score descending, breaking ties by ID
  scored.sort((a, b) => {
    if (Math.abs(b.finalScore - a.finalScore) > 0.0001) {
      return b.finalScore - a.finalScore
    }
    return String(a.song.id).localeCompare(String(b.song.id))
  })

  return scored.slice(0, limit)
}
