import type { Song } from '../../types'
import type { ExternalTrack, MatchedTrackItem } from '../../types/import'
import { searchSongs } from '../../api/saavn'
import {
  normalizeSongTitle,
  normalizeArtistName,
  analyzeTrackVersion,
} from '../../lib/recommendation/deduplication/songIdentity'
import {
  getAllArtistTokens,
  haveOverlappingArtists,
  areSongsDuplicate,
} from '../../lib/utils/queueDeduplication'
import { scoreSongCandidate } from '../../lib/search/canonicalSongMatcher'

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
 * Weighted Multi-Signal Model:
 * 1. Title Similarity: 0.40
 * 2. Artist Similarity: 0.30
 * 3. Album Similarity: 0.10
 * 4. Duration Similarity: 0.15
 * 5. Version Similarity & Original Protection: 0.05
 */
export function scoreCandidate(externalTrack: ExternalTrack, candidate: Song): number {
  let score = 0

  const normExtTitle = normalizeSongTitle(externalTrack.title)
  const normCandTitle = normalizeSongTitle(candidate.name)

  // 1. Title Similarity (up to 0.40)
  if (normExtTitle && normCandTitle) {
    if (normExtTitle === normCandTitle) {
      score += 0.40
    } else if (normCandTitle.includes(normExtTitle) || normExtTitle.includes(normCandTitle)) {
      score += 0.32
    } else {
      const sim = tokenSimilarity(normExtTitle, normCandTitle)
      score += sim * 0.25
    }
  }

  // 2. Artist Similarity (up to 0.30)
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
    extArtistTokens.some((ea) =>
      candArtistTokens.some(
        (ca: string) => ca === ea || (ca.length >= 4 && (ca.includes(ea) || ea.includes(ca)))
      )
    )

  if (hasArtistOverlap) {
    score += 0.30
  } else if (extArtistTokens.length === 0) {
    // Neutral if external track metadata has no artist listed
    score += 0.10
  }

  // 3. Album Similarity (up to 0.10)
  if (externalTrack.album && candidate.album?.name) {
    const normExtAlbum = normalizeSongTitle(externalTrack.album)
    const normCandAlbum = normalizeSongTitle(candidate.album.name)
    if (normExtAlbum && normCandAlbum) {
      if (normExtAlbum === normCandAlbum) {
        score += 0.10
      } else if (normExtAlbum.includes(normCandAlbum) || normCandAlbum.includes(normExtAlbum)) {
        score += 0.07
      }
    }
  } else if (!externalTrack.album) {
    // If external source had no album, give partial credit if title & artist match
    if (hasArtistOverlap && normExtTitle === normCandTitle) {
      score += 0.05
    }
  }

  // 4. Duration Similarity (up to 0.15)
  if (externalTrack.durationMs && candidate.duration) {
    const extSec = Math.round(externalTrack.durationMs / 1000)
    const candSec = Number(candidate.duration) || 0

    if (candSec > 0 && extSec > 0) {
      const diff = Math.abs(extSec - candSec)
      if (diff <= 3) {
        score += 0.15
      } else if (diff <= 7) {
        score += 0.10
      } else if (diff <= 15) {
        score += 0.05
      } else if (diff > 45) {
        score -= 0.25 // Heavy penalty for completely different length recording
      }
    }
  } else {
    // No duration available for comparison
    if (score >= 0.5) score += 0.07
  }

  // 5. Version Alignment & Original-Version Protection (up to 0.05 + penalties)
  const extVersion = analyzeTrackVersion(syntheticExtSong)
  const candVersion = analyzeTrackVersion(candidate)

  if (!extVersion.isAlternate && !candVersion.isAlternate) {
    score += 0.05 // Both are original studio recordings
  } else if (!extVersion.isAlternate && candVersion.isAlternate) {
    // External track is original, but candidate is a remix/live/cover/slowed -> penalize severely
    score -= 0.35
  } else if (extVersion.isAlternate && candVersion.isAlternate) {
    if (extVersion.versionType === candVersion.versionType) {
      // Both match the exact alternate version (e.g. remix)
      score += 0.10
    }
  } else if (extVersion.isAlternate && !candVersion.isAlternate) {
    // External track explicitly requested an alternate version (e.g. remix)
    score -= 0.20
  }

  // 6. Same-Name Song Protection:
  // If title words match but artist has zero overlap, cap score below threshold
  if (!hasArtistOverlap && extArtistTokens.length > 0 && candArtistTokens.length > 0) {
    score = Math.min(score, 0.35)
  }

  return Math.max(0, Math.min(1.0, score))
}

/**
 * Matches a single external track against HeartTune's catalog automatically.
 */
export async function matchSingleTrack(
  externalTrack: ExternalTrack,
  searchCache?: Map<string, Song[]>
): Promise<MatchedTrackItem> {
  const normTitle = normalizeSongTitle(externalTrack.title)
  const primaryArtist = externalTrack.artists[0] || ''
  const primaryQuery = `${normTitle} ${primaryArtist}`.trim()
  const cacheKey = `${normTitle}::${primaryArtist.toLowerCase().trim()}`

  try {
    let candidates: Song[] = []

    if (searchCache && searchCache.has(cacheKey)) {
      candidates = searchCache.get(cacheKey)!
    } else {
      // 1. Primary query: clean normalized title + primary artist
      let searchResult = await searchSongs(primaryQuery, 1, 25)
      candidates = searchResult.results || []

      // 2. Fallback query if 0 candidates found
      if (candidates.length === 0 && normTitle) {
        searchResult = await searchSongs(normTitle, 1, 25)
        candidates = searchResult.results || []
      }

      // 3. Fallback query with raw title if normalized title stripped critical words
      if (candidates.length === 0 && externalTrack.title && externalTrack.title !== normTitle) {
        const rawClean = externalTrack.title.replace(/[()[\]{}]/g, ' ').replace(/\s+/g, ' ').trim()
        if (rawClean && rawClean !== normTitle) {
          searchResult = await searchSongs(rawClean, 1, 25)
          candidates = searchResult.results || []
        }
      }

      if (searchCache) {
        searchCache.set(cacheKey, candidates)
      }
    }

    if (candidates.length === 0) {
      return {
        externalTrack,
        status: 'NOT_FOUND',
        candidateSongs: [],
        matchScore: 0,
        reason: 'No matching songs found in catalog',
      }
    }

    // Score all candidates using canonicalSongMatcher + scoreCandidate
    const scored = candidates
      .map((candidate, sourceRank) => {
        const canonicalResult = scoreSongCandidate(candidate, primaryQuery, {
          knownArtist: primaryArtist,
          knownAlbum: externalTrack.album,
          knownDurationSec: externalTrack.durationMs ? Math.round(externalTrack.durationMs / 1000) : undefined,
          sourceRank,
        })
        const importScore = scoreCandidate(externalTrack, candidate)
        const blendedScore = 0.5 * importScore + 0.5 * canonicalResult.totalScore
        return {
          candidate,
          score: blendedScore,
        }
      })
      .sort((a, b) => b.score - a.score)

    // Deduplicate candidates so multiple releases/albums of the SAME song don't compete
    const uniqueCandidates: Array<{ candidate: Song; score: number }> = []
    for (const item of scored) {
      const isDuplicate = uniqueCandidates.some((existing) =>
        areSongsDuplicate(existing.candidate, item.candidate)
      )
      if (!isDuplicate) {
        uniqueCandidates.push(item)
      }
    }

    const top = uniqueCandidates[0]
    const second = uniqueCandidates[1]

    if (!top || top.score < 0.40) {
      return {
        externalTrack,
        status: 'NOT_FOUND',
        candidateSongs: scored.slice(0, 2).map((s) => s.candidate),
        matchScore: top?.score || 0,
        reason: 'No confident match found in catalog',
      }
    }

    // High or safe confidence (score >= 0.55):
    if (top.score >= 0.55) {
      // Check for genuine ambiguity between two DISTINCT, NON-DUPLICATE songs
      const isGenuineAmbiguity = Boolean(
        second &&
          second.score >= 0.52 &&
          top.score - second.score < 0.05 &&
          !areSongsDuplicate(top.candidate, second.candidate)
      )

      if (isGenuineAmbiguity) {
        return {
          externalTrack,
          status: 'AMBIGUOUS',
          selectedSong: top.candidate, // Top match is pre-selected as the best guess
          candidateSongs: uniqueCandidates.slice(0, 3).map((s) => s.candidate),
          matchScore: top.score,
          reason: 'Multiple close matches found',
        }
      }

      // Safe automatic match!
      return {
        externalTrack,
        status: 'MATCHED',
        selectedSong: top.candidate,
        candidateSongs: uniqueCandidates.slice(0, 3).map((s) => s.candidate),
        matchScore: top.score,
      }
    }

    // Moderate score (0.40 - 0.55)
    // If title and artist are reasonably aligned, accept as MATCHED
    const extArtists = externalTrack.artists.map((a) => normalizeArtistName(a)).filter(Boolean)
    const candArtists = getAllArtistTokens(top.candidate)
    const hasArtistOverlap =
      extArtists.length === 0 ||
      extArtists.some((ea) =>
        candArtists.some(
          (ca: string) => ca === ea || (ca.length >= 4 && (ca.includes(ea) || ea.includes(ca)))
        )
      )

    if (top.score >= 0.45 && hasArtistOverlap) {
      return {
        externalTrack,
        status: 'MATCHED',
        selectedSong: top.candidate,
        candidateSongs: uniqueCandidates.slice(0, 3).map((s) => s.candidate),
        matchScore: top.score,
      }
    }

    // Truly borderline case
    return {
      externalTrack,
      status: 'AMBIGUOUS',
      selectedSong: top.candidate,
      candidateSongs: uniqueCandidates.slice(0, 3).map((s) => s.candidate),
      matchScore: top.score,
      reason: 'Low confidence match needs review',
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
 * Batches track matching with bounded concurrency, request deduplication, and progress reporting.
 */
export async function matchTracksBatch(
  tracks: ExternalTrack[],
  onProgress?: (matchedCount: number, total: number) => void
): Promise<MatchedTrackItem[]> {
  const results: MatchedTrackItem[] = new Array(tracks.length)
  const searchCache = new Map<string, Song[]>()
  const concurrency = 4
  let completed = 0

  for (let i = 0; i < tracks.length; i += concurrency) {
    const chunk = tracks.slice(i, i + concurrency)
    const chunkPromises = chunk.map(async (track, indexInChunk) => {
      const globalIndex = i + indexInChunk
      const match = await matchSingleTrack(track, searchCache)
      results[globalIndex] = match
      completed++
      onProgress?.(completed, tracks.length)
    })

    await Promise.all(chunkPromises)

    // Gentle 30ms yield between chunks to prevent rate-limit pressure
    if (i + concurrency < tracks.length) {
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
  }

  return results
}
