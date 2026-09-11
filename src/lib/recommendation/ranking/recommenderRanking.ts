import type { Song } from '../../../types'
import type {
  CandidateTrack,
  ScoredRecommendation,
  UserListeningContext,
} from '../types'
import { minMaxNormalize } from './normalizer'

export interface RankingOptions {
  context?: UserListeningContext
  recentlyPlayedSongIds?: string[] // chronological: index 0 is most recent
  likedSongIds?: Set<string>
  isColdStart?: boolean
  limit?: number
}

/**
 * Calculates recency boost:
 * Gives appropriate preference to tracks released within the last 6–12 months (~1 year),
 * while ensuring older classic tracks are not unduly penalized (floor at 0.5).
 */
export function calculateRecencyBoost(song: Song): number {
  const currentYear = new Date().getFullYear()
  const releaseYear = parseInt(song.year || `${currentYear}`, 10)

  if (isNaN(releaseYear)) return 0.5

  const diffYears = currentYear - releaseYear
  if (diffYears <= 1) {
    return 1.0 // Peak boost for recent tracks (6-12 months)
  }
  if (diffYears <= 2) {
    return 0.85
  }
  if (diffYears <= 5) {
    return 0.7
  }
  // Older classic tracks are preserved with a stable baseline of 0.5
  return 0.5
}

/**
 * Calculates context score matching time of day and device context.
 * Morning (06:00-12:00): acoustic/peaceful/energetic morning tunes.
 * Workout/Afternoon (12:00-17:00): upbeat / rhythmic.
 * Evening/Night (17:00-06:00): party/relaxing/romantic.
 */
export function calculateContextScore(
  song: Song,
  context?: UserListeningContext
): number {
  if (!context) return 0.5

  let score = 0.5
  const name = song.name.toLowerCase()
  const duration = song.duration || 210

  if (context.timeOfDay === 'morning') {
    if (/morning|sunrise|acoustic|peace|bhakti|devotional|flute|raga|calm|soft/i.test(name)) {
      score += 0.4
    }
  } else if (context.timeOfDay === 'afternoon') {
    if (/energy|workout|beat|fast|hit|popular|groove/i.test(name)) {
      score += 0.3
    }
  } else if (context.timeOfDay === 'evening') {
    if (/party|dance|chill|vibes|remix|club/i.test(name)) {
      score += 0.3
    }
  } else if (context.timeOfDay === 'night') {
    if (/sleep|lofi|unplugged|slow|acoustic|night|moon|romantic|sad|deep/i.test(name)) {
      score += 0.4
    }
  }

  // Device context: mobile users often prefer compact hit tracks (<240s)
  if (context.device === 'mobile' && duration > 120 && duration < 240) {
    score += 0.1
  }

  return Math.max(0.1, Math.min(1.0, score))
}

/**
 * Calculates already-listened penalty:
 * Penalizes tracks excessively played recently, but allows familiar favorites to return naturally.
 */
export function calculateAlreadyListenedPenalty(
  songId: string,
  recentlyPlayedSongIds: string[] = []
): number {
  if (!recentlyPlayedSongIds.length) return 0.0

  // Count how many times and how recently the song appears
  let occurrences = 0
  let recencyRank = -1

  for (let i = 0; i < recentlyPlayedSongIds.length; i++) {
    if (recentlyPlayedSongIds[i] === songId) {
      occurrences++
      if (recencyRank === -1) recencyRank = i
    }
  }

  if (occurrences === 0) return 0.0

  // If played in the very last 3 tracks, high penalty
  if (recencyRank < 3) {
    return Math.min(1.0, 0.6 + occurrences * 0.15)
  }

  // If played within last 10 tracks
  if (recencyRank < 10) {
    return Math.min(0.8, 0.3 + occurrences * 0.1)
  }

  // Played earlier: graduated mild penalty to allow familiar tracks to re-enter
  return Math.min(0.4, occurrences * 0.08)
}

/**
 * Implements Stage 2: Multi-Signal Recommendation Ranking
 * 
 * Formula:
 * score = 0.35 * collaborative_score
 *       + 0.25 * content_similarity
 *       + 0.15 * popularity_score
 *       + 0.10 * recency_boost
 *       + 0.10 * context_score
 *       - 0.15 * already_listened_penalty
 *       - 0.10 * diversity_penalty
 * 
 * Includes 5-10% controlled exploration and cold-start fallback.
 * Returns top 30–50 tracks.
 */
export function rankCandidates(
  candidates: CandidateTrack[],
  options: RankingOptions = {}
): ScoredRecommendation[] {
  if (!candidates.length) return []

  const {
    context,
    recentlyPlayedSongIds = [],
    isColdStart = false,
    limit = 35,
  } = options

  // 1. Normalize individual candidate signals across the pool
  const rawCollab = candidates.map((c) => c.collaborativeScore)
  const rawContent = candidates.map((c) => c.contentScore)
  const rawPop = candidates.map((c) => c.popularityScore)

  const normCollab = minMaxNormalize(rawCollab, 0.5)
  const normContent = minMaxNormalize(rawContent, 0.5)
  const normPop = minMaxNormalize(rawPop, 0.5)

  // 2. Pre-score candidates with the base terms
  interface InterimScored {
    candidate: CandidateTrack
    collabScore: number
    contentScore: number
    popScore: number
    recencyBoost: number
    contextScore: number
    listenedPenalty: number
    baseScore: number
  }

  const preScored: InterimScored[] = candidates.map((candidate, idx) => {
    let cScore = normCollab[idx]
    let contScore = normContent[idx]
    let pScore = normPop[idx]

    // Cold-start adjustments: if user has no collaborative profile, amplify popularity & content
    if (isColdStart) {
      cScore = 0.3
      pScore = Math.max(pScore, 0.7)
      contScore = Math.max(contScore, 0.6)
    }

    const recencyBoost = calculateRecencyBoost(candidate.song)
    const contextScore = calculateContextScore(candidate.song, context)
    const listenedPenalty = calculateAlreadyListenedPenalty(
      candidate.trackId,
      recentlyPlayedSongIds
    )

    // Base score before diversity penalty and exploration
    const baseScore =
      0.35 * cScore +
      0.25 * contScore +
      0.15 * pScore +
      0.10 * recencyBoost +
      0.10 * contextScore -
      0.15 * listenedPenalty

    return {
      candidate,
      collabScore: cScore,
      contentScore: contScore,
      popScore: pScore,
      recencyBoost,
      contextScore,
      listenedPenalty,
      baseScore,
    }
  })

  // Sort by base score descending
  preScored.sort((a, b) => b.baseScore - a.baseScore)

  // 3. Apply Diversity Penalty iteratively (Maximal Marginal Relevance style)
  // Penalizes multiple tracks from the exact same artist or album in the recommendation window
  const finalRanked: ScoredRecommendation[] = []
  const artistCounts = new Map<string, number>()
  const albumCounts = new Map<string, number>()

  for (const item of preScored) {
    const primaryArtist = item.candidate.song.artists?.primary?.[0]?.name || 'Unknown'
    const albumName = item.candidate.song.album?.name || 'Unknown'

    const curArtistCount = artistCounts.get(primaryArtist) || 0
    const curAlbumCount = albumCounts.get(albumName) || 0

    // Graduated diversity penalty:
    // 0 for 1st song from artist
    // 0.4 for 2nd song
    // 0.8 for 3rd song
    // 1.0 for 4th+ song
    let diversityPenalty = 0.0
    if (curArtistCount === 1) diversityPenalty += 0.4
    else if (curArtistCount === 2) diversityPenalty += 0.8
    else if (curArtistCount >= 3) diversityPenalty += 1.0

    if (curAlbumCount >= 2) diversityPenalty += 0.3
    diversityPenalty = Math.min(1.0, diversityPenalty)

    const finalScore = item.baseScore - 0.10 * diversityPenalty

    artistCounts.set(primaryArtist, curArtistCount + 1)
    albumCounts.set(albumName, curAlbumCount + 1)

    finalRanked.push({
      song: item.candidate.song,
      finalScore,
      breakdown: {
        collaborativeScore: item.collabScore,
        contentSimilarity: item.contentScore,
        popularityScore: item.popScore,
        recencyBoost: item.recencyBoost,
        contextScore: item.contextScore,
        alreadyListenedPenalty: item.listenedPenalty,
        diversityPenalty,
        explorationBoost: 0,
      },
    })
  }

  // Re-sort with diversity penalties applied
  finalRanked.sort((a, b) => b.finalScore - a.finalScore)

  // 4. Controlled Exploration:
  // Randomly boost ~5–10% of lower-ranked but diverse candidates
  const targetOutputCount = Math.max(30, Math.min(50, limit))
  const topSlice = finalRanked.slice(0, targetOutputCount)
  const explorationPool = finalRanked.slice(targetOutputCount, targetOutputCount + 40)

  if (explorationPool.length > 0) {
    const numToBoost = Math.max(1, Math.floor(targetOutputCount * 0.08)) // ~8%
    // Filter candidates with reasonable confidence (score > 0.4) and fresh artists
    const eligibleExplorers = explorationPool.filter(
      (cand) => cand.finalScore > 0.35 && (artistCounts.get(cand.song.artists?.primary?.[0]?.name || '') || 0) <= 2
    )

    for (let i = 0; i < Math.min(numToBoost, eligibleExplorers.length); i++) {
      const luckyIndex = Math.floor(Math.random() * eligibleExplorers.length)
      const explorer = eligibleExplorers.splice(luckyIndex, 1)[0]
      if (explorer) {
        explorer.breakdown.explorationBoost = 0.15
        explorer.finalScore += 0.15
        // Replace an item in the lower quadrant of topSlice
        const replaceIdx = targetOutputCount - 1 - i
        if (replaceIdx >= 0 && replaceIdx < topSlice.length) {
          topSlice[replaceIdx] = explorer
        }
      }
    }
  }

  // Return final top 30-50 tracks sorted by final score
  topSlice.sort((a, b) => b.finalScore - a.finalScore)
  return topSlice
}
