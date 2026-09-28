import type { Song } from '../../types'
import type { ExternalTrack, MatchedTrackItem } from '../../types/import'
import { searchSongs } from '../../api/saavn'
import {
  normalizeSongTitle,
  normalizeArtistName,
  analyzeTrackVersion,
} from '../../lib/recommendation/deduplication/songIdentity'
import { getAllArtistTokens, haveOverlappingArtists } from '../../lib/utils/queueDeduplication'

/**
 * Calculates string similarity using Jaccard token overlap.
 */
function tokenSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1.0

  const tokensA = new Set(a.split(/\s+/).filter(Boolean))
  const tokensB = new Set(b.split(/\s+/).filter(Boolean))

  if (tokensA.size === 0 || tokensB.size === 0) return 0

  let intersection = 0
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection++
  }

  const union = tokensA.size + tokensB.size - intersection
  return union > 0 ? intersection / union : 0
}

/**
 * Scores how well a HeartTune catalog candidate matches an external track.
 */
export function scoreCandidate(externalTrack: ExternalTrack, candidate: Song): number {
  let score = 0

  const normExtTitle = normalizeSongTitle(externalTrack.title)
  const normCandTitle = normalizeSongTitle(candidate.name)

  // 1. Title Similarity (up to 0.40)
  if (normExtTitle === normCandTitle) {
    score += 0.40
  } else if (normExtTitle && normCandTitle && (normCandTitle.includes(normExtTitle) || normExtTitle.includes(normCandTitle))) {
    score += 0.28
  } else {
    const sim = tokenSimilarity(normExtTitle, normCandTitle)
    score += sim * 0.25
  }

  // 2. Artist Similarity (up to 0.35)
  const syntheticExtSong: Song = {
    id: 'ext',
    name: externalTrack.title,
    type: 'song',
    duration: externalTrack.durationMs ? Math.round(externalTrack.durationMs / 1000) : 0,
    album: { id: '', name: externalTrack.album || '' },
    artists: {
      primary: externalTrack.artists.map((name, i) => ({ id: `${i}`, name })),
    },
    image: [],
    downloadUrl: [],
  }

  const extArtistTokens = externalTrack.artists.map((a) => normalizeArtistName(a)).filter(Boolean)
  const candArtistTokens = getAllArtistTokens(candidate)

  const hasArtistOverlap =
    haveOverlappingArtists(syntheticExtSong, candidate) ||
    extArtistTokens.some((ea) => candArtistTokens.some((ca: string) => ca === ea || (ca.length >= 4 && (ca.includes(ea) || ea.includes(ca)))))

  if (hasArtistOverlap) {
    score += 0.35
  } else if (extArtistTokens.length === 0) {
    // If no artist info was available on the external track, give neutral score
    score += 0.10
  }

  // 3. Duration Similarity (up to 0.20)
  if (externalTrack.durationMs && candidate.duration) {
    const extSec = Math.round(externalTrack.durationMs / 1000)
    const candSec = Number(candidate.duration) || 0

    if (candSec > 0 && extSec > 0) {
      const diff = Math.abs(extSec - candSec)
      if (diff <= 3) {
        score += 0.20
      } else if (diff <= 7) {
        score += 0.15
      } else if (diff <= 15) {
        score += 0.05
      } else if (diff > 45) {
        score -= 0.30 // Major duration mismatch penalty
      }
    }
  } else {
    // No duration to compare, grant partial credit if titles and artists are solid
    if (score >= 0.5) score += 0.08
  }

  // 4. Version Alignment & Original-Version Protection
  const extVersion = analyzeTrackVersion(syntheticExtSong)
  const candVersion = analyzeTrackVersion(candidate)

  if (!extVersion.isAlternate && candVersion.isAlternate) {
    // External track is original, but candidate is a remix/live/cover/slowed -> penalize
    score -= 0.35
  } else if (extVersion.isAlternate && candVersion.isAlternate) {
    if (extVersion.versionType === candVersion.versionType) {
      // Both match the exact alternate version (e.g. remix)
      score += 0.15
    }
  }

  // 5. Same-Name Song Protection:
  // If title words match but artist has zero overlap and duration is significantly off,
  // ensure score drops below threshold
  if (!hasArtistOverlap && extArtistTokens.length > 0 && candArtistTokens.length > 0) {
    score = Math.min(score, 0.40)
  }

  return Math.max(0, Math.min(1.0, score))
}

/**
 * Matches a single external track against HeartTune's catalog.
 */
export async function matchSingleTrack(externalTrack: ExternalTrack): Promise<MatchedTrackItem> {
  const primaryArtist = externalTrack.artists[0] || ''
  const query = `${externalTrack.title} ${primaryArtist}`.trim()

  try {
    const searchResult = await searchSongs(query, 1, 8)
    const candidates = searchResult.results || []

    if (candidates.length === 0) {
      return {
        externalTrack,
        status: 'NOT_FOUND',
        candidateSongs: [],
        matchScore: 0,
        reason: 'No matching songs found in catalog',
      }
    }

    // Score all candidates
    const scored = candidates
      .map((candidate) => ({
        candidate,
        score: scoreCandidate(externalTrack, candidate),
      }))
      .sort((a, b) => b.score - a.score)

    const top = scored[0]
    const second = scored[1]

    // High confidence match
    if (top && top.score >= 0.70) {
      // If second candidate is very close and ambiguous
      if (second && second.score >= 0.65 && top.score - second.score < 0.05) {
        return {
          externalTrack,
          status: 'AMBIGUOUS',
          selectedSong: top.candidate,
          candidateSongs: scored.slice(0, 3).map((s) => s.candidate),
          matchScore: top.score,
          reason: 'Multiple close matches found',
        }
      }

      return {
        externalTrack,
        status: 'MATCHED',
        selectedSong: top.candidate,
        candidateSongs: scored.slice(0, 3).map((s) => s.candidate),
        matchScore: top.score,
      }
    }

    // Moderate confidence match -> AMBIGUOUS (Needs review)
    if (top && top.score >= 0.45) {
      return {
        externalTrack,
        status: 'AMBIGUOUS',
        selectedSong: top.candidate,
        candidateSongs: scored.slice(0, 3).map((s) => s.candidate),
        matchScore: top.score,
        reason: 'Possible match needs review',
      }
    }

    // Low score -> NOT_FOUND
    return {
      externalTrack,
      status: 'NOT_FOUND',
      candidateSongs: scored.slice(0, 2).map((s) => s.candidate),
      matchScore: top?.score || 0,
      reason: 'Low confidence match below threshold',
    }
  } catch {
    return {
      externalTrack,
      status: 'NOT_FOUND',
      candidateSongs: [],
      matchScore: 0,
      reason: 'Search request error',
    }
  }
}

/**
 * Batches track matching with bounded concurrency and progress reporting.
 */
export async function matchTracksBatch(
  tracks: ExternalTrack[],
  onProgress?: (matchedCount: number, total: number) => void
): Promise<MatchedTrackItem[]> {
  const results: MatchedTrackItem[] = new Array(tracks.length)
  const concurrency = 4
  let completed = 0

  for (let i = 0; i < tracks.length; i += concurrency) {
    const chunk = tracks.slice(i, i + concurrency)
    const chunkPromises = chunk.map(async (track, indexInChunk) => {
      const globalIndex = i + indexInChunk
      const match = await matchSingleTrack(track)
      results[globalIndex] = match
      completed++
      onProgress?.(completed, tracks.length)
    })

    await Promise.all(chunkPromises)

    // Gentle 30ms yield between chunks to prevent CPU / rate-limit pressure
    if (i + concurrency < tracks.length) {
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
  }

  return results
}
