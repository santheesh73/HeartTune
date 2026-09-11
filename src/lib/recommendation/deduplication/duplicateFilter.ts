import type { Song } from '../../../types'
import type { CandidateTrack } from '../types'
import {
  getCanonicalSongKey,
  analyzeTrackVersion,
} from './songIdentity'

export interface DeduplicationOptions {
  userId?: string | null
  recentlyPlayedSongIds?: string[]
  recentlyRecommendedKeys?: Set<string>
  skippedSongIds?: Set<string>
  allowFamiliarFavorites?: boolean
}

interface RecentRecommendationSession {
  timestamp: number
  canonicalKeys: string[]
}

// In-memory sliding window history of recent recommendation sessions per user
const userRecentRecommendations = new Map<string, RecentRecommendationSession[]>()
const HISTORY_SESSION_LIMIT = 4
const HISTORY_TTL_MS = 2 * 60 * 60 * 1000 // 2 hours

/**
 * Computes a canonical suitability score to pick the best original version
 * from a cluster of candidates representing the same underlying song.
 */
export function computeCanonicalScore(candidate: CandidateTrack): number {
  const song = candidate.song
  const analysis = analyzeTrackVersion(song)
  let score = 0

  // 1. Original version priority (+50 for clean original studio release)
  if (!analysis.isAlternate) {
    score += 50
  } else {
    score += analysis.originalityScore * 25
  }

  // 2. Official Album context (+15 for official studio album or original soundtrack)
  const albumName = (song.album?.name || '').toLowerCase()
  if (
    albumName &&
    !albumName.includes('remix') &&
    !albumName.includes('single') &&
    !albumName.includes('cover') &&
    !albumName.includes('karaoke')
  ) {
    score += 15
  }

  // 3. Metadata completeness: valid audio stream, artwork, duration sanity, valid release year
  if (song.downloadUrl && song.downloadUrl.length > 0) score += 5
  if (song.image && song.image.length > 0) score += 5
  const duration = song.duration || 0
  if (duration >= 120 && duration <= 360) score += 5 // Typical studio track duration
  if (song.year && parseInt(song.year, 10) > 1950) score += 5

  // 4. Candidate generation relevance signals
  const sourceSignals =
    (candidate.collaborativeScore || 0) +
    (candidate.contentScore || 0) +
    (candidate.popularityScore || 0)
  score += sourceSignals * 10

  // 5. Popularity tie-breaker (play count log scaled up to 10 points)
  if (song.playCount && song.playCount > 0) {
    score += Math.min(10, Math.log10(song.playCount + 1))
  }

  return score
}

/**
 * Given multiple candidates representing the same underlying song,
 * selects the single best canonical original candidate.
 */
export function selectCanonicalCandidate(candidates: CandidateTrack[]): CandidateTrack {
  if (candidates.length === 1) return candidates[0]

  let bestCandidate = candidates[0]
  let bestScore = computeCanonicalScore(candidates[0])

  for (let i = 1; i < candidates.length; i++) {
    const cand = candidates[i]
    const score = computeCanonicalScore(cand)
    if (score > bestScore) {
      bestScore = score
      bestCandidate = cand
    }
  }

  return bestCandidate
}

/**
 * Filters merged candidate pools:
 * 1. Groups candidates by canonical song identity.
 * 2. Selects the canonical original version, filtering out alternate versions (Remix, Live, etc.).
 * 3. Applies cross-session deduplication against recent recommendation/play history.
 */
export function filterAndSelectCanonicalCandidates(
  candidates: CandidateTrack[],
  options: DeduplicationOptions = {}
): CandidateTrack[] {
  if (!candidates.length) return []

  const {
    recentlyPlayedSongIds = [],
    recentlyRecommendedKeys = new Set<string>(),
    skippedSongIds = new Set<string>(),
  } = options

  // 1. Group candidates by canonical key
  const candidateGroups = new Map<string, CandidateTrack[]>()
  for (const candidate of candidates) {
    if (!candidate?.song?.id) continue
    const key = getCanonicalSongKey(candidate.song)
    if (!candidateGroups.has(key)) {
      candidateGroups.set(key, [])
    }
    candidateGroups.get(key)!.push(candidate)
  }

  // 2. Select canonical winner per group and apply history filters
  const recentPlayTopSet = new Set(recentlyPlayedSongIds.slice(0, 8)) // Most recently played tracks
  const result: CandidateTrack[] = []

  for (const [canonicalKey, group] of candidateGroups.entries()) {
    const canonicalWinner = selectCanonicalCandidate(group)

    // Check recent skips: omit tracks the user recently skipped
    if (skippedSongIds.has(canonicalWinner.trackId)) {
      continue
    }

    // Check immediate play history: omit tracks played in the very last few songs
    if (recentPlayTopSet.has(canonicalWinner.trackId)) {
      continue
    }

    // Cross-recommendation deduplication:
    // If this canonical song was already recommended in the user's most recent session,
    // deprioritize or exclude it to allow fresh tracks to surface.
    // (Only exclude if we have plenty of candidate variety).
    if (recentlyRecommendedKeys.has(canonicalKey) && candidateGroups.size > 80) {
      continue
    }

    result.push(canonicalWinner)
  }

  return result
}

/**
 * Session-Level Deduplication:
 * Guarantees that within a single recommendation response or playlist,
 * the same underlying canonical song never appears twice.
 * Preserves the ranked order of the input tracks.
 */
export function deduplicateRecommendations(tracks: Song[]): Song[] {
  if (!tracks.length) return []

  const seenCanonicalKeys = new Set<string>()
  const seenTrackIds = new Set<string>()
  const uniqueTracks: Song[] = []

  for (const song of tracks) {
    if (!song?.id) continue

    // Track ID check
    if (seenTrackIds.has(song.id)) continue

    // Canonical composition check
    const canonicalKey = getCanonicalSongKey(song)
    if (seenCanonicalKeys.has(canonicalKey)) continue

    seenCanonicalKeys.add(canonicalKey)
    seenTrackIds.add(song.id)
    uniqueTracks.push(song)
  }

  return uniqueTracks
}

/**
 * Records the served recommendations for a user to maintain
 * cross-recommendation history and prevent consecutive duplicate feeds.
 */
export function recordRecommendedSongKeys(userId: string, tracks: Song[]): void {
  if (!userId || !tracks.length) return

  const canonicalKeys = tracks.map((t) => getCanonicalSongKey(t)).filter(Boolean)
  const sessions = userRecentRecommendations.get(userId) || []

  // Add new session
  sessions.unshift({
    timestamp: Date.now(),
    canonicalKeys,
  })

  // Keep only the most recent sessions within TTL
  const now = Date.now()
  const pruned = sessions
    .filter((s) => now - s.timestamp < HISTORY_TTL_MS)
    .slice(0, HISTORY_SESSION_LIMIT)

  userRecentRecommendations.set(userId, pruned)
}

/**
 * Retrieves the set of canonical song keys recommended to the user
 * across their recent recommendation sessions.
 */
export function getRecentRecommendedCanonicalKeys(userId?: string | null): Set<string> {
  if (!userId) return new Set<string>()

  const sessions = userRecentRecommendations.get(userId)
  if (!sessions || !sessions.length) return new Set<string>()

  const now = Date.now()
  const keys = new Set<string>()

  for (const session of sessions) {
    if (now - session.timestamp < HISTORY_TTL_MS) {
      session.canonicalKeys.forEach((k) => keys.add(k))
    }
  }

  return keys
}

/**
 * Clears recommendation session history for a user (useful for tests or profile reset).
 */
export function clearRecentRecommendedHistory(userId?: string): void {
  if (userId) {
    userRecentRecommendations.delete(userId)
  } else {
    userRecentRecommendations.clear()
  }
}
