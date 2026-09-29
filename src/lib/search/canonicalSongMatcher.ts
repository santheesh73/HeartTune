import type { Song } from '../../types'
import {
  analyzeTrackVersion,
  normalizeSongTitle,
  normalizeArtistName,
  type AlternateVersionType,
} from '../recommendation/deduplication/songIdentity'
import { getAllArtistTokens } from '../utils/queueDeduplication'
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
  yearScore: number
  isCanonicalOriginal: boolean
  detectedVersion?: AlternateVersionType | 'canonical'
  confidence: 'high' | 'medium' | 'low'
  reasons: string[]
}

export interface MatcherOptions {
  knownDurationSec?: number
  knownAlbum?: string
  knownArtist?: string
  knownYear?: number
  language?: string
  sourceRank?: number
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
    .replace(/[^\w\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Produces an alphanumeric key (no spaces, no punctuation) for resilient initials and phrase matching:
 * e.g. "A.R. Rahman", "AR Rahman", "A R Rahman" -> "arrahman"
 * "Tum Hi Ho", "tum-hi-ho" -> "tumhiho"
 */
export function toAlphanumericKey(text: string): string {
  if (!text) return ''
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/gi, '')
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
 * "Perfect acoustic" -> intent = 'acoustic', cleanQuery = "Perfect"
 */
export function detectVersionIntent(rawQuery: string): VersionIntent {
  const norm = normalizeSearchText(rawQuery)
  const keywords: string[] = []

  const versionPatterns: Array<{ type: AlternateVersionType; pattern: RegExp }> = [
    { type: 'slowed', pattern: /\b(?:slowed(?:\s*(?:and|\+)?\s*reverb)?|slow\s*(?:and|\+)?\s*reverb|reverb)\b/i },
    { type: 'sped_up', pattern: /\b(?:sped\s*up|speed\s*up|nightcore)\b/i },
    { type: 'remix', pattern: /\b(?:remix(?:ed)?|dj\s*mix|club\s*mix|dance\s*mix|extended\s*mix|vip\s*mix|rework|mashup|bootleg|dub)\b/i },
    { type: 'live', pattern: /\b(?:live(?:\s+at|\s+in|\s+version)?|unplugged|concert|tour|session)\b/i },
    { type: 'acoustic', pattern: /\b(?:acoustic(?:\s+version)?)\b/i },
    { type: 'cover', pattern: /\b(?:cover(?:\s+version)?|tribute)\b/i },
    { type: 'instrumental', pattern: /\b(?:instrumental(?:\s+version)?|backing\s*track|minus\s*one)\b/i },
    { type: 'karaoke', pattern: /\b(?:karaoke(?:\s+version)?)\b/i },
    { type: 'lofi', pattern: /\b(?:lo-?fi(?:\s+version)?|chillhop)\b/i },
    { type: 'reprise', pattern: /\b(?:reprise|part\s*2|pt\.?\s*2)\b/i },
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
 * Checks if a candidate is a likely cover recording by inspecting artist names, title tags, and album.
 */
export function isCoverRecording(song: Song): boolean {
  if (!song) return false
  const title = (song.name || '').toLowerCase()
  const album = (song.album?.name || '').toLowerCase()
  const primaryArtists = Array.isArray(song.artists?.primary)
    ? song.artists.primary.map((a) => (typeof a === 'string' ? a : a?.name || '').toLowerCase())
    : []
  const rawSingers = typeof (song as unknown as Record<string, unknown>).singers === 'string'
    ? (song as unknown as Record<string, unknown>).singers as string
    : ''
  const artistText = `${primaryArtists.join(' ')} ${rawSingers}`.toLowerCase()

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
    'the piano guys',
  ]

  return (
    coverKeywords.some((kw) => title.includes(kw) || album.includes(kw) || artistText.includes(kw)) ||
    /\b(?:tribute\s+to|originally\s+performed\s+by)\b/i.test(title)
  )
}

/**
 * Checks for non-canonical version indicators across all candidate metadata fields.
 */
function detectCandidateVersionType(
  candidate: Song
): { versionType: AlternateVersionType | 'canonical'; isAlternate: boolean; reasons: string[] } {
  const analysis = analyzeTrackVersion(candidate)
  const isCover = isCoverRecording(candidate)

  if (isCover) {
    return {
      versionType: 'cover',
      isAlternate: true,
      reasons: ['Cover or tribute recording'],
    }
  }

  if (analysis.isAlternate && analysis.versionType) {
    return {
      versionType: analysis.versionType,
      isAlternate: true,
      reasons: analysis.reasons || [],
    }
  }

  // Also check raw title & album against version indicators
  const rawTitle = (candidate.name || '').toLowerCase()
  const rawAlbum = (candidate.album?.name || '').toLowerCase()
  const fullMeta = `${rawTitle} ${rawAlbum}`

  if (/\b(?:remix|dj\s*mix|club\s*mix|dance\s*mix|extended\s*mix|mashup|bootleg|dub)\b/i.test(fullMeta)) {
    return { versionType: 'remix', isAlternate: true, reasons: ['Remix indicator in metadata'] }
  }
  if (/\b(?:live|unplugged|concert|in\s*concert|tour)\b/i.test(fullMeta)) {
    return { versionType: 'live', isAlternate: true, reasons: ['Live recording indicator'] }
  }
  if (/\b(?:slowed|reverb)\b/i.test(fullMeta)) {
    return { versionType: 'slowed', isAlternate: true, reasons: ['Slowed indicator in metadata'] }
  }
  if (/\b(?:sped\s*up|speed\s*up|nightcore)\b/i.test(fullMeta)) {
    return { versionType: 'sped_up', isAlternate: true, reasons: ['Sped-up indicator in metadata'] }
  }
  if (/\b(?:instrumental|karaoke|backing\s*track)\b/i.test(fullMeta)) {
    return { versionType: 'instrumental', isAlternate: true, reasons: ['Instrumental indicator in metadata'] }
  }
  if (/\b(?:acoustic)\b/i.test(fullMeta)) {
    return { versionType: 'acoustic', isAlternate: true, reasons: ['Acoustic indicator in metadata'] }
  }
  if (/\b(?:remaster(?:ed)?)\b/i.test(fullMeta)) {
    return { versionType: 'remaster', isAlternate: false, reasons: ['Official remaster'] }
  }

  return {
    versionType: 'canonical',
    isAlternate: false,
    reasons: ['Original studio recording'],
  }
}

/**
 * Extracts and collects all normalized artist representations for a candidate.
 */
function extractCandidateArtists(candidate: Song): {
  primaryName: string
  normPrimary: string
  alphaPrimary: string
  allNames: string[]
  allAlphaKeys: string[]
} {
  const allNames: string[] = []
  let primaryName = ''

  if (Array.isArray(candidate.artists?.primary)) {
    for (const a of candidate.artists.primary) {
      const name = typeof a === 'string' ? a : a?.name || ''
      if (name) {
        if (!primaryName) primaryName = name
        allNames.push(name)
      }
    }
  }

  if (Array.isArray(candidate.artists?.all)) {
    for (const a of candidate.artists.all) {
      const name = typeof a === 'string' ? a : a?.name || ''
      if (name && !allNames.includes(name)) {
        allNames.push(name)
      }
    }
  }

  const raw = candidate as unknown as Record<string, unknown>
  if (!primaryName && typeof raw.primaryArtists === 'string') {
    primaryName = (raw.primaryArtists as string).split(',')[0]?.trim() || ''
  }
  if (typeof raw.primaryArtists === 'string') {
    raw.primaryArtists.split(',').forEach((p) => {
      const trimmed = p.trim()
      if (trimmed && !allNames.includes(trimmed)) allNames.push(trimmed)
    })
  }
  if (typeof raw.singers === 'string') {
    raw.singers.split(',').forEach((p) => {
      const trimmed = p.trim()
      if (trimmed && !allNames.includes(trimmed)) allNames.push(trimmed)
    })
  }
  if (typeof raw.artist === 'string' && !allNames.includes(raw.artist as string)) {
    allNames.push(raw.artist as string)
  }

  const normPrimary = normalizeSearchText(primaryName)
  const alphaPrimary = toAlphanumericKey(primaryName)
  const allAlphaKeys = Array.from(
    new Set([
      ...allNames.map(toAlphanumericKey).filter((k) => k.length >= 2),
      ...getAllArtistTokens(candidate),
    ])
  )

  return {
    primaryName,
    normPrimary,
    alphaPrimary,
    allNames,
    allAlphaKeys,
  }
}

/**
 * Evaluates how strongly a candidate song matches a query, prioritizing original recordings.
 * Follows the multi-signal weighted formula:
 * - Title match (35%)
 * - Artist match (30%)
 * - Version / Originality (20%)
 * - Duration match (8%)
 * - Album match (5%)
 * - Year / Release match (2%)
 */
export function scoreSongCandidate(
  candidate: Song,
  query: string,
  options: MatcherOptions = {}
): CandidateScoreResult {
  const reasons: string[] = []
  const { intent: versionIntent, cleanQuery } = detectVersionIntent(query)
  const normQuery = cleanQuery
  const alphaQuery = toAlphanumericKey(cleanQuery)
  const queryTokens = normQuery.split(/\s+/).filter(Boolean)

  const rawTitle = candidate.name || ''
  const baseTitle = normalizeSongTitle(rawTitle)
  const normCandCoreTitle = normalizeSearchText(baseTitle)
  const normCandRawTitle = normalizeSearchText(rawTitle)
  const alphaCandCore = toAlphanumericKey(baseTitle)
  const alphaCandRaw = toAlphanumericKey(rawTitle)

  const artistInfo = extractCandidateArtists(candidate)
  const { normPrimary: normCandPrimary, alphaPrimary: alphaCandPrimary, allAlphaKeys: candArtistAlphaKeys, allNames: candArtistNames } = artistInfo

  // 1. Title Similarity (0.35 weight)
  let titleScore: number
  if (
    normCandCoreTitle === normQuery ||
    normCandRawTitle === normQuery ||
    (alphaCandCore && alphaCandCore === alphaQuery) ||
    (alphaCandRaw && alphaCandRaw === alphaQuery)
  ) {
    titleScore = 1.0
    reasons.push('Exact title match')
  } else if (
    normCandCoreTitle.startsWith(normQuery) ||
    normQuery.startsWith(normCandCoreTitle) ||
    (alphaCandCore.length >= 3 && alphaQuery.startsWith(alphaCandCore)) ||
    (alphaQuery.length >= 3 && alphaCandCore.startsWith(alphaQuery))
  ) {
    titleScore = 0.90
    reasons.push('Title prefix/containment match')
  } else if (
    normCandRawTitle.includes(normQuery) ||
    normQuery.includes(normCandCoreTitle) ||
    (alphaCandCore.length >= 4 && alphaQuery.includes(alphaCandCore))
  ) {
    titleScore = 0.80
    reasons.push('Title substring match')
  } else {
    const overlapCore = tokenOverlap(normCandCoreTitle, normQuery)
    const overlapRaw = tokenOverlap(normCandRawTitle, normQuery)
    titleScore = Math.max(overlapCore, overlapRaw)
    if (titleScore > 0.5) reasons.push('High token overlap')
  }

  // 2. Artist Similarity (0.30 weight)
  let artistScore = 0.5 // Default neutral if query doesn't specify artist

  // Check if query mentions any of candidate's artists (handling initials: e.g. "A.R. Rahman" vs "AR Rahman")
  const queryContainsCandidateArtist =
    (alphaCandPrimary.length >= 3 && alphaQuery.includes(alphaCandPrimary)) ||
    candArtistAlphaKeys.some((tok) => tok.length >= 3 && alphaQuery.includes(tok)) ||
    candArtistNames.some((n) => {
      const normN = normalizeSearchText(n)
      return normN.length >= 3 && normQuery.includes(normN)
    })

  // Check if user provided knownArtist (e.g. from Spotify import or explicit filter)
  let knownArtistMatch = false
  if (options.knownArtist) {
    const alphaKnown = toAlphanumericKey(options.knownArtist)
    const normKnown = normalizeSearchText(options.knownArtist)
    knownArtistMatch =
      (alphaCandPrimary.length >= 3 && (alphaCandPrimary === alphaKnown || alphaCandPrimary.includes(alphaKnown) || alphaKnown.includes(alphaCandPrimary))) ||
      candArtistAlphaKeys.some((ca) => ca === alphaKnown || ca.includes(alphaKnown) || alphaKnown.includes(ca)) ||
      candArtistNames.some((n) => {
        const normN = normalizeSearchText(n)
        return normN === normKnown || normN.includes(normKnown) || normKnown.includes(normN)
      })
  }

  if (queryContainsCandidateArtist || knownArtistMatch) {
    artistScore = 1.0
    reasons.push('Primary artist match in query')
  } else if (options.knownArtist && !knownArtistMatch) {
    // Explicit known artist from external track was NOT matched -> strong penalty
    artistScore = 0.10
    reasons.push('Known artist mismatch')
  } else {
    // Check if query is compound: e.g. "Kesariya Arijit Singh"
    let tokenFoundCount = 0
    queryTokens.forEach((qTok) => {
      if (qTok.length >= 3) {
        const alphaTok = toAlphanumericKey(qTok)
        if (
          candArtistAlphaKeys.some((k) => k.includes(alphaTok)) ||
          candArtistNames.some((n) => normalizeSearchText(n).includes(qTok))
        ) {
          tokenFoundCount++
        }
      }
    })
    if (tokenFoundCount > 0) {
      artistScore = Math.min(1.0, 0.70 + tokenFoundCount * 0.15)
      reasons.push('Artist tokens matched in query')
    }
  }

  // Check if query is a pure artist query (e.g. "Arijit Singh" or "A.R. Rahman")
  const isPureArtistQuery =
    (alphaCandPrimary && alphaCandPrimary === alphaQuery) ||
    candArtistAlphaKeys.some((tok) => tok === alphaQuery && tok.length >= 3) ||
    (candArtistNames.some((n) => normalizeSearchText(n) === normQuery)) ||
    (queryTokens.length > 0 && queryTokens.every((tok) => {
      const aTok = toAlphanumericKey(tok)
      return candArtistAlphaKeys.some((ca) => ca.includes(aTok))
    }))

  if (isPureArtistQuery) {
    // When searching an artist, songs by that artist are highly relevant
    titleScore = Math.max(titleScore, 0.85)
    artistScore = 1.0
    reasons.push('Artist search match')
  } else if (
    ((alphaCandCore.length >= 3 && alphaQuery.includes(alphaCandCore)) ||
      normQuery.includes(normCandCoreTitle) ||
      normCandCoreTitle.includes(normQuery)) &&
    (queryContainsCandidateArtist ||
      (alphaCandPrimary.length >= 3 && alphaQuery.includes(alphaCandPrimary)) ||
      (normCandPrimary && normQuery.includes(normCandPrimary)))
  ) {
    // Both title AND artist are matched in a compound query: e.g. "Arijit Singh Tum Hi Ho"
    titleScore = Math.max(titleScore, 0.95)
    artistScore = 1.0
    reasons.push('Compound artist and title match')
  }

  // 3. Version & Originality Analysis (0.20 weight)
  const candidateVersion = detectCandidateVersionType(candidate)
  const isCanonicalOriginal = !candidateVersion.isAlternate || candidateVersion.versionType === 'remaster'
  let versionScore: number

  if (versionIntent === 'original') {
    if (candidateVersion.versionType === 'canonical' || isCanonicalOriginal) {
      versionScore = 1.0
      reasons.push('Original studio recording')
    } else if (candidateVersion.versionType === 'remaster') {
      // Remastered releases are official representations of the canonical recording (Section 7)
      versionScore = 0.98
      reasons.push('Official remaster')
    } else if (candidateVersion.versionType === 'edit') {
      versionScore = 0.85
      reasons.push('Radio edit')
    } else if (candidateVersion.versionType === 'acoustic') {
      versionScore = 0.55
      reasons.push('Acoustic version penalty')
    } else if (candidateVersion.versionType === 'live') {
      versionScore = 0.35
      reasons.push('Live performance penalty')
    } else if (candidateVersion.versionType === 'remix') {
      versionScore = 0.30
      reasons.push('Remix penalty')
    } else if (candidateVersion.versionType === 'slowed') {
      versionScore = 0.20
      reasons.push('Slowed/reverb penalty')
    } else if (candidateVersion.versionType === 'sped_up') {
      versionScore = 0.20
      reasons.push('Sped-up penalty')
    } else if (candidateVersion.versionType === 'instrumental' || candidateVersion.versionType === 'karaoke') {
      versionScore = 0.10
      reasons.push('Instrumental/karaoke penalty')
    } else if (candidateVersion.versionType === 'cover') {
      versionScore = 0.10
      reasons.push('Cover/tribute penalty')
    } else {
      versionScore = 0.40
      reasons.push('Alternate version penalty')
    }
  } else {
    // User explicitly requested a special version (e.g. remix, live, slowed)
    if (candidateVersion.versionType === versionIntent) {
      versionScore = 1.0
      reasons.push(`Matches requested version intent: ${versionIntent}`)
    } else if (isCanonicalOriginal) {
      versionScore = 0.50 // Still acceptable, but version match preferred
    } else {
      versionScore = 0.25 // Wrong alternate version
    }
  }

  // 4. Duration Similarity (0.08 weight) - Section 13 tolerance bands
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

  // 5. Album & Soundtrack Context (0.05 weight) - Section 14
  let albumScore = 0.5
  const candAlbum = normalizeSearchText(candidate.album?.name || '')
  const alphaAlbum = toAlphanumericKey(candidate.album?.name || '')

  if (options.knownAlbum) {
    const normKnownAlbum = normalizeSearchText(options.knownAlbum)
    const alphaKnownAlbum = toAlphanumericKey(options.knownAlbum)
    if (candAlbum && normKnownAlbum) {
      if (candAlbum === normKnownAlbum || alphaAlbum === alphaKnownAlbum) {
        albumScore = 1.0
        reasons.push('Exact album match')
      } else if (candAlbum.includes(normKnownAlbum) || normKnownAlbum.includes(candAlbum)) {
        albumScore = 0.85
      } else {
        albumScore = 0.30
      }
    }
  } else if (candAlbum) {
    // Check if album name was referenced in search query (e.g. "Brahmastra")
    if (normQuery.includes(candAlbum) || (alphaAlbum.length >= 4 && alphaQuery.includes(alphaAlbum))) {
      albumScore = 0.95
      reasons.push('Album mentioned in search query')
    }
  }

  // 6. Year Match (0.02 weight) - Section 15
  let yearScore = 0.5
  const candYear = Number(candidate.year) || 0
  if (options.knownYear && options.knownYear > 0 && candYear > 0) {
    const yDiff = Math.abs(candYear - options.knownYear)
    if (yDiff === 0) {
      yearScore = 1.0
    } else if (yDiff <= 1) {
      yearScore = 0.85
    } else if (yDiff <= 3) {
      yearScore = 0.65
    } else {
      yearScore = 0.40
    }
  }

  // Upstream position tie-breaker (Sections 7 & 22)
  let sourceRankScore = 0
  if (typeof options.sourceRank === 'number' && options.sourceRank >= 0) {
    sourceRankScore = Math.max(0, 0.03 - options.sourceRank * 0.005)
    if (options.sourceRank === 0) {
      reasons.push('Upstream primary position')
    }
  }

  // Multi-signal weighted composite formula (100% total + sourceRank tie-breaker)
  let totalScore =
    0.35 * titleScore +
    0.30 * artistScore +
    0.20 * versionScore +
    0.08 * durationScore +
    0.05 * albumScore +
    0.02 * yearScore +
    sourceRankScore

  // Sanity Caps:
  // When user did NOT ask for a version, covers, slowed, instrumental, or remixes
  // can never exceed a canonical studio original.
  if (versionIntent === 'original') {
    if (candidateVersion.versionType === 'cover' || candidateVersion.versionType === 'karaoke') {
      totalScore = Math.min(totalScore, 0.40)
    } else if (candidateVersion.versionType === 'instrumental') {
      totalScore = Math.min(totalScore, 0.40)
    } else if (candidateVersion.versionType === 'slowed' || candidateVersion.versionType === 'sped_up') {
      totalScore = Math.min(totalScore, 0.50)
    } else if (candidateVersion.versionType === 'remix') {
      totalScore = Math.min(totalScore, 0.58)
    } else if (candidateVersion.versionType === 'live') {
      totalScore = Math.min(totalScore, 0.62)
    }
  }

  // If query had an explicit artist, but candidate has a completely different artist with zero token match
  if (options.knownArtist && artistScore <= 0.20) {
    totalScore = Math.min(totalScore, 0.30)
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
    yearScore,
    isCanonicalOriginal,
    detectedVersion: candidateVersion.versionType,
    confidence,
    reasons,
  }
}

/**
 * Builds a unique recording signature for deduplicating multiple catalog editions of the same recording.
 * Uses normalized base title + primary artist key + duration bucket (within ~4s).
 */
export function buildRecordingSignature(song: Song, detectedVersion = 'orig'): string {
  const normTitle = normalizeSongTitle(song.name)
  const primaryArtist = normalizeArtistName(song.artists?.primary?.[0]?.name || '')
  const durBucket = Math.round((Number(song.duration) || 0) / 4)
  if (detectedVersion !== 'orig' && detectedVersion !== 'canonical') {
    const rawNorm = normalizeSearchText(song.name)
    return `${rawNorm}::${primaryArtist}::${detectedVersion}`
  }
  return `${normTitle}::${primaryArtist}::${durBucket}::orig`
}

/**
 * Deduplicates and ranks song candidates to always surface the canonical/original recording.
 * Guarantees deterministic order (ties broken by song ID).
 * Preserves all legitimate alternate versions in results, ranked below canonical version.
 */
export function rankSongCandidates(
  candidates: Song[],
  query: string,
  options: MatcherOptions = {}
): Song[] {
  if (!candidates.length) return []

  // 1. Score each candidate preserving upstream source rank
  const scored = candidates.map((candidate, idx) =>
    scoreSongCandidate(candidate, query, {
      ...options,
      sourceRank: typeof options.sourceRank === 'number' ? options.sourceRank : idx,
    })
  )

  // Development debugging log (Section 36)
  logSearchDecision(query, scored)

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

/**
 * Musify-style findSongByDuration enhanced with HeartTune's canonical ranking layer.
 * Matches external tracks by retrieving candidates, filtering by duration tolerance,
 * matching artist tokens, and scoring canonical originality (Sections 26 & 27).
 */
export async function findSongByDuration(
  query: string,
  expectedDurationSec: number,
  artist?: string,
  options: MatcherOptions = {}
): Promise<Song | null> {
  const trimmed = (query || '').trim()
  if (!trimmed) return null

  // Search candidate songs (Musify baseline limit: 10)
  const { searchSongs: fetchSongs, filterFullSongs: cleanSongs } = await import('../../api/saavn')
  const res = await fetchSongs(trimmed, 1, 10).catch(() => ({ results: [], total: 0 }))
  const candidates = cleanSongs(res.results || [])
  if (candidates.length === 0) return null

  const scored = candidates.map((cand, sourceRank) => {
    const scoreResult = scoreSongCandidate(cand, trimmed, {
      ...options,
      knownArtist: artist || options.knownArtist,
      knownDurationSec: expectedDurationSec,
      sourceRank,
    })
    return { cand, scoreResult }
  })

  // Sort by totalScore descending, breaking ties by duration closeness
  scored.sort((a, b) => {
    if (Math.abs(b.scoreResult.totalScore - a.scoreResult.totalScore) > 0.05) {
      return b.scoreResult.totalScore - a.scoreResult.totalScore
    }
    const diffA = Math.abs((Number(a.cand.duration) || 0) - expectedDurationSec)
    const diffB = Math.abs((Number(b.cand.duration) || 0) - expectedDurationSec)
    return diffA - diffB
  })

  const best = scored[0]
  if (best && best.scoreResult.totalScore >= 0.45) {
    return best.cand
  }
  return candidates[0] || null
}

/**
 * Development debugging helper (Section 36).
 * Enabled only when __HEARTTUNE_SEARCH_DEBUG__ is active in window to avoid production log spam.
 */
export function logSearchDecision(query: string, scored: CandidateScoreResult[]): void {
  if (
    typeof window !== 'undefined' &&
    (window as unknown as { __HEARTTUNE_SEARCH_DEBUG__?: boolean }).__HEARTTUNE_SEARCH_DEBUG__
  ) {
    console.groupCollapsed(`[HeartTune Search] Query: "${query}" (${scored.length} candidates)`)
    scored.slice(0, 5).forEach((item, idx) => {
      console.log(
        `#${idx + 1} | "${item.song.name}" | Artist: ${item.song.artists?.primary?.[0]?.name || 'Unknown'} | ` +
        `Version: ${item.detectedVersion} | Total: ${(item.totalScore * 100).toFixed(1)} | ` +
        `Title: ${(item.titleScore * 100).toFixed(0)} | Artist: ${(item.artistScore * 100).toFixed(0)} | ` +
        `Version: ${(item.versionScore * 100).toFixed(0)} | Dur: ${(item.durationScore * 100).toFixed(0)} | Playable: ${isSongPlayable(item.song)}`
      )
    })
    console.groupEnd()
  }
}

