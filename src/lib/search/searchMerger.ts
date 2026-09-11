import type { Song } from '../../types'
import type { HybridSearchCandidate } from './types'
import { minMaxNormalize } from '../recommendation/ranking/normalizer'
import { calculateDecayedPopularity } from '../recommendation/candidates/trendingPopularity'

export interface RawLexicalCandidate {
  trackId: string
  song: Song
  lexicalScore: number
}

export interface RawSemanticCandidate {
  trackId: string
  song: Song
  semanticScore: number
}

/**
 * Merges lexical and semantic search results, deduplicating tracks and preserving both signals.
 * Normalizes scores so they are comparable before personalized re-ranking.
 */
export function mergeSearchResults(
  lexicalResults: RawLexicalCandidate[],
  semanticResults: RawSemanticCandidate[]
): HybridSearchCandidate[] {
  const mergedMap = new Map<string, HybridSearchCandidate>()

  const getOrCreate = (song: Song): HybridSearchCandidate => {
    let cand = mergedMap.get(song.id)
    if (!cand) {
      const popScore = calculateDecayedPopularity(song, 30)
      cand = {
        trackId: song.id,
        song,
        lexicalScore: 0,
        semanticScore: 0,
        collaborativeScore: 0,
        popularityScore: popScore,
      }
      mergedMap.set(song.id, cand)
    }
    return cand
  }

  // 1. Ingest lexical results
  lexicalResults.forEach((item) => {
    const cand = getOrCreate(item.song)
    cand.lexicalScore = Math.max(cand.lexicalScore, item.lexicalScore)
  })

  // 2. Ingest semantic results
  semanticResults.forEach((item) => {
    const cand = getOrCreate(item.song)
    cand.semanticScore = Math.max(cand.semanticScore, item.semanticScore)
  })

  const candidateList = Array.from(mergedMap.values())
  if (!candidateList.length) return []

  // 3. Normalize lexical & semantic scores to [0, 1]
  const rawLex = candidateList.map((c) => c.lexicalScore)
  const rawSem = candidateList.map((c) => c.semanticScore)

  const normLex = minMaxNormalize(rawLex, 0.5)
  const normSem = minMaxNormalize(rawSem, 0.5)

  candidateList.forEach((cand, idx) => {
    cand.lexicalScore = normLex[idx]
    cand.semanticScore = normSem[idx]
  })

  return candidateList
}
