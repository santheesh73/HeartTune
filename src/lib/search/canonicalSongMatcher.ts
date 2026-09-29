import type { Song } from '../../types'
import {
  analyzeTrackVersion,
  normalizeSongTitle,
  normalizeArtistName,
  type AlternateVersionType,
} from '../recommendation/deduplication/songIdentity'
import { getAllArtistTokens, haveOverlappingArtists } from '../utils/queueDeduplication'
import { isSongPlayable, getSongs, resolvePlayableSong } from '../../api/saavn'

export type VersionIntentType = AlternateVersionType | 'original'

export interface VersionIntent {
  intent: VersionIntentType
  cleanQuery: string
  rawKeywords: string[]
}

export interface CandidateScoreResult {
  song: Song
  totalScore: number
  titleScore: number
  artistScore: number
  versionScore: number
  durationScore: number
  albumScore: number
  isCanonicalOriginal: boolean
  detectedVersion?: AlternateVersionType
  confidence: 'high' | 'medium' | 'low'
  reasons: string[]
}

export interface MatcherOptions {
  knownDurationSec?: number
  knownAlbum?: string
  knownArtist?: string
  language?: string
}

/**
 * Normalizes query string for robust text comparison:
 * - Unicode NFKD normalization
 * - Strip diacritics/accents
 * - Decodes HTML entities
 * - Removes quotes and apostrophes
 * - Converts punctuation/separators to spaces
 * - Collapses repeated whitespace
 */
export function normalizeSearchText(text: string): string {
  if (!text) return ''
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .toLowerCase()
    .replace(/['"’‘“”`]/g, '')
    .replace(/[^a-z0-9\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Computes Jaccard token overlap between two strings.
 */
export function tokenOverlap(strA: string, strB: string): number {
  if (!strA || !strB) return 0
  if (strA === strB) return 1.0

  const tokensA = new Set(strA.split(/\s+/).filter(Boolean))
  const tokensB = new Set(strB.split(/\s+/).filter(Boolean))

  if (tokensA.size === 0 || tokensB.size === 0) return 0

  let intersection = 0
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++
  }

  const union = tokensA.size + tokensB.size - intersection
  return union > 0 ? intersection / union : 0
}

/**
 * Detects whether the user explicitly requested a special version in their query.
 * For example:
 * "Kesariya" -> intent = 'original', cleanQuery = "Kesariya"
 * "Kesariya remix" -> intent = 'remix', cleanQuery = "Kesariya"
 * "Stay live" -> intent = 'live', cleanQuery = "Stay"
 * "Blinding lights slowed reverb" -> intent = 'slowed', cleanQuery = "Blinding lights"
 */
export function detectVersionIntent(rawQuery: string): VersionIntent {
  const norm = normalizeSearchText(rawQuery)
  const keywords: string[] = []

  const versionPatterns: Array<{ type: AlternateVersionType; pattern: RegExp }> = [
    { type: 'slowed', pattern: /\b(?:slowed(?:\s*(?:and|\+)?\s*reverb)?|reverb)\b/i },
    { type: 'sped_up', pattern: /\b(?:sped\s*up|speed\s*up|nightcore)\b/i },
    { type: 'remix', pattern: /\b(?:remix|dj\s*mix|club\s*mix|dance\s*mix|rework|mashup|bootleg)\b/i },
    { type: 'live', pattern: /\b(?:live(?:\s+at|\s+in|\s+version)?|unplugged|concert|tour)\b/i },
    { type: 'acoustic', pattern: /\b(?:acoustic(?:\s+version)?)\b/i },
    { type: 'cover', pattern: /\b(?:cover(?:\s+version)?|tribute)\b/i },
    { type: 'instrumental', pattern: /\b(?:instrumental(?:\s+version)?|backing\s*track)\b/i },
    { type: 'karaoke', pattern: /\b(?:karaoke(?:\s+version)?)\b/i },
    { type: 'lofi', pattern: /\b(?:lo-?fi(?:\s+version)?)\b/i },
    { type: 'reprise', pattern: /\b(?:reprise|part\s*2|pt\s*2)\b/i },
  ]

  let detectedIntent: VersionIntentType = 'original'
  let cleanQuery = norm

  for (const { type, pattern } of versionPatterns) {
    if (pattern.test(cleanQuery)) {
      detectedIntent = type
      keywords.push(type)
      cleanQuery = cleanQuery.replace(pattern, ' ').replace(/\s+/g, ' ').trim()
      break
    }
  }

  return {
    intent: detectedIntent,
    cleanQuery: cleanQuery || norm,
    rawKeywords: keywords,
  }
}

/**
 * Checks if a candidate is a likely cover recording by inspecting artist names and title tags.
 */
export function isCoverRecording(song: Song): boolean {
  if (!song) return false
  const title = (song.name || '').toLowerCase()
  const album = (song.album?.name || '').toLowerCase()
  const primaryArtists = Array.isArray(song.artists?.primary)
    ? song.artists.primary.map((a) => (typeof a === 'string' ? a : a?.name || '').toLowerCase())
    : []
  const artistText = primaryArtists.join(' ')

  const coverKeywords = [
    'cover',
    'tribute',
    'karaoke',
    're-recorded',
    'cover band',
    'piano version',
    'guitar version',
    'acoustic cover',
    'piano cover',
    'as made famous by',
    'in the style of',
  ]

  return (
    coverKeywords.some((kw) => title.includes(kw) || album.includes(kw) || artistText.includes(kw)) ||
    /\b(?:tribute\s+to|originally\s+performed\s+by)\b/i.test(title)
  )
}

/**
 * Evaluates how strongly a candidate song matches a query, prioritizing original recordings.
 */
export function scoreSongCandidate(
  candidate: Song,
  query: string,
  options: MatcherOptions = {}
): CandidateScoreResult {
  const reasons: string[] = []
  const { intent: versionIntent, cleanQuery } = detectVersionIntent(query)
  const normQuery = cleanQuery
  const queryTokens = normQuery.split(/\s+/).filter(Boolean)

  const rawTitle = candidate.name || ''
  const normCandCoreTitle = normalizeSearchText(normalizeSongTitle(rawTitle))
  const normCandRawTitle = normalizeSearchText(rawTitle)

  // 1. Title Similarity (0.35 weight)
  let titleScore = 0
  if (normCandCoreTitle === normQuery || normCandRawTitle === normQuery) {
    titleScore = 1.0
    reasons.push('Exact title match')
  } else if (normCandCoreTitle.startsWith(normQuery) || normQuery.startsWith(normCandCoreTitle)) {
    titleScore = 0.88
    reasons.push('Title prefix/containment match')
  } else if (normCandRawTitle.includes(normQuery) || normQuery.includes(normCandCoreTitle)) {
    titleScore = 0.78
    reasons.push('Title substring match')
  } else {
    const overlapCore = tokenOverlap(normCandCoreTitle, normQuery)
    const overlapRaw = tokenOverlap(normCandRawTitle, normQuery)
    titleScore = Math.max(overlapCore, overlapRaw)
    if (titleScore > 0.5) reasons.push('High token overlap')
  }

  // 2. Artist Similarity (0.30 weight)
  let artistScore = 0.5 // Default neutral if query doesn't specify artist
  const candArtistTokens = getAllArtistTokens(candidate)
  const candPrimaryArtist = candidate.artists?.primary?.[0]?.name || ''
  const normCandPrimary = normalizeSearchText(candPrimaryArtist)

  // Check if query contains any of the candidate's artist names
  const queryContainsCandidateArtist = candArtistTokens.some(
    (tok: string) => tok.length >= 3 && normQuery.includes(tok)
  )

  // Also check if user provided knownArtist (e.g. from Spotify import)
  let knownArtistMatch = false
  if (options.knownArtist) {
    const normKnown = normalizeArtistName(options.knownArtist)
    knownArtistMatch = candArtistTokens.some(
      (ca: string) => ca === normKnown || ca.includes(normKnown) || normKnown.includes(ca)
    )
  }

  if (queryContainsCandidateArtist || knownArtistMatch) {
    artistScore = 1.0
    reasons.push('Primary artist match in query')
  } else if (options.knownArtist && !knownArtistMatch) {
    // Explicit known artist from external track was NOT matched -> strong penalty
    artistScore = 0.15
    reasons.push('Known artist mismatch')
  } else {
    // Check if query is compound: e.g. "Kesariya Arijit Singh"
    let tokenFoundCount = 0
    queryTokens.forEach((qTok) => {
      if (candArtistTokens.includes(qTok) || (normCandPrimary && normCandPrimary.includes(qTok))) {
        tokenFoundCount++
      }
    })
    if (tokenFoundCount > 0) {
      artistScore = Math.min(1.0, 0.7 + tokenFoundCount * 0.15)
      reasons.push('Artist tokens matched in query')
    }
  }

  // Check if query is an artist search (e.g. "Arijit Singh")
  const isPureArtistQuery =
    (normCandPrimary && normCandPrimary === normQuery) ||
    candArtistTokens.some((tok) => tok === normQuery && tok.length >= 3) ||
    (queryTokens.length > 0 && queryTokens.every((tok) => candArtistTokens.some((ca) => ca.includes(tok))))

  if (isPureArtistQuery) {
    // When searching an artist, the song by that artist is highly relevant
    titleScore = Math.max(titleScore, 0.85)
    artistScore = 1.0
    reasons.push('Artist search match')
  } else if (
    (normQuery.includes(normCandCoreTitle) || normCandCoreTitle.includes(normQuery)) &&
    (queryContainsCandidateArtist || (normCandPrimary && normQuery.includes(normCandPrimary)))
  ) {
    // Both title AND artist are matched in the compound query
    titleScore = Math.max(titleScore, 0.95)
    artistScore = 1.0
    reasons.push('Compound artist and title match')
  }

  // 3. Version & Originality Analysis (0.20 weight)
  const versionAnalysis = analyzeTrackVersion(candidate)
  const isCover = isCoverRecording(candidate)
  let versionScore = 1.0
  const isCanonicalOriginal = !versionAnalysis.isAlternate && !isCover

  if (versionIntent === 'original') {
    if (isCanonicalOriginal) {
      versionScore = 1.0
      reasons.push('Original studio recording')
    } else if (versionAnalysis.versionType === 'remaster') {
      versionScore = 0.95
      reasons.push('Official remaster')
    } else if (versionAnalysis.versionType === 'edit') {
      versionScore = 0.85
      reasons.push('Radio edit')
    } else if (versionAnalysis.versionType === 'acoustic') {
      versionScore = 0.55
      reasons.push('Acoustic version')
    } else if (versionAnalysis.versionType === 'live') {
      versionScore = 0.35
      reasons.push('Live performance penalty')
    } else if (versionAnalysis.versionType === 'remix') {
      versionScore = 0.30
      reasons.push('Remix penalty')
    } else if (versionAnalysis.versionType === 'slowed') {
      versionScore = 0.20
      reasons.push('Slowed/reverb penalty')
    } else if (versionAnalysis.versionType === 'sped_up') {
      versionScore = 0.20
      reasons.push('Sped-up penalty')
    } else if (versionAnalysis.versionType === 'instrumental' || versionAnalysis.versionType === 'karaoke') {
      versionScore = 0.10
      reasons.push('Instrumental/karaoke penalty')
    } else if (isCover || versionAnalysis.versionType === 'cover') {
      versionScore = 0.10
      reasons.push('Cover/tribute penalty')
    } else {
      versionScore = 0.40
      reasons.push('Alternate version penalty')
    }
  } else {
    // User explicitly requested a special version (e.g. remix, live, slowed)
    if (versionAnalysis.versionType === versionIntent || (versionIntent === 'cover' && isCover)) {
      versionScore = 1.0
      reasons.push(`Matches requested version intent: ${versionIntent}`)
    } else if (isCanonicalOriginal) {
      versionScore = 0.50 // Still acceptable, but version match preferred
    } else {
      versionScore = 0.25 // Wrong alternate version
    }
  }

  // 4. Duration Similarity (0.08 weight)
  let durationScore = 0.5 // Default neutral
  if (options.knownDurationSec && candidate.duration) {
    const candSec = Number(candidate.duration) || 0
    if (candSec > 0 && options.knownDurationSec > 0) {
      const diff = Math.abs(candSec - options.knownDurationSec)
      if (diff <= 3) {
        durationScore = 1.0
        reasons.push('Exact duration match (<= 3s)')
      } else if (diff <= 7) {
        durationScore = 0.85
      } else if (diff <= 15) {
        durationScore = 0.65
      } else if (diff <= 30) {
        durationScore = 0.40
      } else {
        durationScore = 0.10
        reasons.push('Duration mismatch (> 30s)')
      }
    }
  }

  // 5. Album & Soundtrack Context (0.07 weight)
  let albumScore = 0.5
  const candAlbum = normalizeSearchText(candidate.album?.name || '')
  if (options.knownAlbum) {
    const normKnownAlbum = normalizeSearchText(options.knownAlbum)
    if (candAlbum && normKnownAlbum) {
      if (candAlbum === normKnownAlbum) {
        albumScore = 1.0
        reasons.push('Exact album match')
      } else if (candAlbum.includes(normKnownAlbum) || normKnownAlbum.includes(candAlbum)) {
        albumScore = 0.85
      }
    }
  } else if (candAlbum) {
    // Check if album name was referenced in query (e.g. "Brahmastra")
    if (normQuery.includes(candAlbum) || (candAlbum.length >= 4 && normQuery.includes(candAlbum.slice(0, 5)))) {
      albumScore = 0.95
      reasons.push('Album mentioned in search query')
    }
  }

  // Multi-signal weighted composite formula
  let totalScore =
    0.35 * titleScore +
    0.30 * artistScore +
    0.20 * versionScore +
    0.08 * durationScore +
    0.07 * albumScore

  // Sanity Caps:
  // When user did NOT ask for a version, covers, slowed, instrumental, or remixes
  // can never exceed a canonical studio original.
  if (versionIntent === 'original') {
    if (isCover) {
      totalScore = Math.min(totalScore, 0.45)
    } else if (versionAnalysis.versionType === 'instrumental' || versionAnalysis.versionType === 'karaoke') {
      totalScore = Math.min(totalScore, 0.40)
    } else if (versionAnalysis.versionType === 'remix' || versionAnalysis.versionType === 'slowed') {
      totalScore = Math.min(totalScore, 0.62)
    }
  }

  // If query had an explicit artist, but candidate has a completely different artist with zero token match
  if (options.knownArtist && artistScore <= 0.20) {
    totalScore = Math.min(totalScore, 0.35)
  }

  const confidence =
    totalScore >= 0.82 ? 'high' : totalScore >= 0.60 ? 'medium' : 'low'

  return {
    song: candidate,
    totalScore: Math.max(0, Math.min(1.0, totalScore)),
    titleScore,
    artistScore,
    versionScore,
    durationScore,
    albumScore,
    isCanonicalOriginal,
    detectedVersion: versionAnalysis.versionType,
    confidence,
    reasons,
  }
}

export function buildRecordingSignature(song: Song, detectedVersion = 'orig'): string {
  const normTitle = normalizeSongTitle(song.name)
  const primaryArtist = normalizeArtistName(song.artists?.primary?.[0]?.name || '')
  const durBucket = Math.round((Number(song.duration) || 0) / 4)
  if (detectedVersion !== 'orig') {
    const rawNorm = normalizeSearchText(song.name)
    return `${rawNorm}::${primaryArtist}::${detectedVersion}`
  }
  return `${normTitle}::${primaryArtist}::${durBucket}::orig`
}

/**
 * Deduplicates and ranks song candidates to always surface the canonical/original recording.
 * Guarantees deterministic order (ties broken by song ID).
 */
export function rankSongCandidates(
  candidates: Song[],
  query: string,
  options: MatcherOptions = {}
): Song[] {
  if (!candidates.length) return []

  // 1. Score each candidate
  const scored = candidates.map((candidate) =>
    scoreSongCandidate(candidate, query, options)
  )

  // 2. Sort deterministically by totalScore descending
  scored.sort((a, b) => {
    if (Math.abs(b.totalScore - a.totalScore) > 0.001) {
      return b.totalScore - a.totalScore
    }
    // Tie-break: prefer canonical original
    if (a.isCanonicalOriginal !== b.isCanonicalOriginal) {
      return a.isCanonicalOriginal ? -1 : 1
    }
    // Tie-break: catalog popularity
    const playA = Number(a.song.playCount) || 0
    const playB = Number(b.song.playCount) || 0
    if (playB !== playA) {
      return playB - playA
    }
    // Deterministic fallback by ID
    return String(a.song.id).localeCompare(String(b.song.id))
  })

  // 3. Deduplicate duplicate releases of the exact same recording
  // (e.g. same core title, same primary artist, and duration within 4 seconds)
  const seenSignatures = new Set<string>()
  const seenIds = new Set<string>()
  const deduplicated: Song[] = []

  for (const item of scored) {
    const s = item.song
    if (!s || !s.id) continue
    if (seenIds.has(s.id)) continue
    seenIds.add(s.id)

    const sig = buildRecordingSignature(s, item.detectedVersion || 'orig')

    if (!seenSignatures.has(sig)) {
      seenSignatures.add(sig)
      deduplicated.push(s)
    }
  }

  return deduplicated
}

/**
 * Validates search candidates and ensures each returned track has a valid playable audio stream.
 * Automatically resolves missing audio sources in batch via getSongs(missingIds) or resolvePlayableSong.
 * Safely excludes unplayable or broken tracks so search results are 100% playable.
 */
export async function ensurePlayableCandidates(
  candidates: Song[],
  maxResolve = 30
): Promise<Song[]> {
  if (!candidates || !candidates.length) return []

  const result: Song[] = []
  const needResolution: Song[] = []

  for (const song of candidates) {
    if (isSongPlayable(song)) {
      result.push(song)
    } else {
      needResolution.push(song)
    }
  }

  // If some candidates lack verified audio streams, batch resolve them
  if (needResolution.length > 0) {
    const targetSlice = needResolution.slice(0, maxResolve)
    const missingIds = targetSlice.map((s) => s.id).filter(Boolean)

    if (missingIds.length > 0) {
      try {
        const resolvedList = await getSongs(missingIds)
        const resolvedMap = new Map<string, Song>()
        for (const r of resolvedList) {
          if (r && r.id && isSongPlayable(r)) {
            resolvedMap.set(r.id, r)
          }
        }

        for (const originalSong of targetSlice) {
          const resolved = resolvedMap.get(originalSong.id)
          if (resolved) {
            result.push({
              ...originalSong,
              ...resolved,
              downloadUrl: resolved.downloadUrl,
              duration: resolved.duration || originalSong.duration,
            })
          } else {
            // Try single track fallback resolution
            try {
              const single = await resolvePlayableSong(originalSong)
              if (isSongPlayable(single)) {
                result.push(single)
              }
            } catch {
              // Genuinely unplayable, exclude from search results
            }
          }
        }
      } catch {
        // Batch lookup failed, try individual fallback
        for (const originalSong of targetSlice.slice(0, 10)) {
          try {
            const single = await resolvePlayableSong(originalSong)
            if (isSongPlayable(single)) {
              result.push(single)
            }
          } catch {
            // Exclude unplayable
          }
        }
      }
    }
  }

  return result
}

// In-flight promise cache to prevent duplicate concurrent searches for identical queries
const inFlightSearchPromises = new Map<string, Promise<unknown>>()

export function deduplicateInFlightRequest<T>(
  key: string,
  fetcher: () => Promise<T>
): Promise<T> {
  const existing = inFlightSearchPromises.get(key)
  if (existing) {
    return existing as Promise<T>
  }

  const promise = fetcher().finally(() => {
    inFlightSearchPromises.delete(key)
  })

  inFlightSearchPromises.set(key, promise)
  return promise
}
