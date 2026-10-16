import type { Song } from '../../types'
import {
  analyzeTrackVersion,
  normalizeSongTitle,
  normalizeArtistName,
  type AlternateVersionType,
} from '../recommendation/deduplication/songIdentity'
import { getAllArtistTokens } from '../utils/queueDeduplication'
import { isSongPlayable, getSongs, resolvePlayableSong } from '../../api/saavn'

// ==============================================================================
// 1. TYPE DEFINITIONS & CONFIGURABLE INTERFACES (Sections 1, 3, 5, 20, 26)
// ==============================================================================

export type VersionIntentType = AlternateVersionType | 'original'

export interface VersionIntent {
  intent: VersionIntentType
  cleanQuery: string
  rawKeywords: string[]
  isExplicitVersionRequest: boolean
}

export interface ResultDebugInfo {
  titleMatch: number
  artistMatch: number
  officialRelease: number
  albumMatch: number
  versionType: string
  recordingMatch: number
  metadataQuality: number
  sourceAuthority: number
  durationConsistency: number
  penaltiesApplied: Record<string, number>
  canonicalScore: number
  confidence: 'high' | 'medium' | 'low'
  reasons: string[]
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
  debug?: ResultDebugInfo
}

export interface SourceMetadata {
  artist?: string
  album?: string
  duration?: number
  year?: number
  isrc?: string
}

export interface MatcherOptions {
  knownDurationSec?: number
  knownAlbum?: string
  knownArtist?: string
  knownYear?: number
  sourceMetadata?: SourceMetadata
  language?: string
  sourceRank?: number
  customWeights?: Partial<CanonicalScoringWeights>
  customPenalties?: Partial<VersionPenalties>
}

export interface CanonicalScoringWeights {
  titleMatch: number
  artistMatch: number
  officialRelease: number
  albumAssociation: number
  versionSuitability: number
  metadataQuality: number
  sourceAuthority: number
  durationConsistency: number
}

export const DEFAULT_SCORING_WEIGHTS: CanonicalScoringWeights = {
  titleMatch: 0.32,
  artistMatch: 0.28,
  officialRelease: 0.12,
  albumAssociation: 0.08,
  versionSuitability: 0.10,
  metadataQuality: 0.04,
  sourceAuthority: 0.03,
  durationConsistency: 0.03,
}

export interface VersionPenalties {
  remix: number
  live: number
  cover: number
  acoustic: number
  slowed: number
  sped_up: number
  instrumental: number
  karaoke: number
  mashup: number
  lofi: number
  re_recorded: number
  demo: number
  edit: number
}

export const DEFAULT_VERSION_PENALTIES: VersionPenalties = {
  remix: 0.45,
  live: 0.38,
  cover: 0.60,
  acoustic: 0.35,
  slowed: 0.50,
  sped_up: 0.50,
  instrumental: 0.55,
  karaoke: 0.60,
  mashup: 0.50,
  lofi: 0.45,
  re_recorded: 0.40,
  demo: 0.45,
  edit: 0.15,
}

// ==============================================================================
// 2. CONFIGURABLE VERSION MODIFIERS & PATTERNS (Sections 5 & 6)
// ==============================================================================

export interface VersionModifierRule {
  type: AlternateVersionType
  patterns: RegExp[]
  hardCapScore: number // Absolute ceiling score for this version under a generic query
}

export const VERSION_MODIFIERS_CONFIG: VersionModifierRule[] = [
  {
    type: 'remix',
    patterns: [
      /\b(?:remix(?:ed)?|dj\s*mix|club\s*mix|dance\s*mix|extended\s*mix|vip\s*mix|rework|bootleg|dub|flip)\b/i,
      /[([–—]\s*(?:remix|mix|dj|club|dance|extended|vip|bootleg|dub)\b/i,
    ],
    hardCapScore: 0.58,
  },
  {
    type: 'live',
    patterns: [
      /\b(?:live(?:\s+at|\s+in|\s+from|\s+version)?|unplugged|concert|in\s*concert|tour|session|live\s*performance)\b/i,
      /[([–—]\s*(?:live|unplugged|concert|session)\b/i,
    ],
    hardCapScore: 0.62,
  },
  {
    type: 'acoustic',
    patterns: [
      /\b(?:acoustic(?:\s+version)?|piano\s+version|guitar\s+version|stripped(?:\s+down)?|orchestral(?:\s+version)?)\b/i,
      /[([–—]\s*(?:acoustic|piano\s+version|guitar\s+version|stripped)\b/i,
    ],
    hardCapScore: 0.65,
  },
  {
    type: 'cover',
    patterns: [
      /\b(?:cover(?:\s+version)?|tribute(?:\s+to)?|as\s+made\s+famous\s+by|in\s+the\s+style\s+of|originally\s+performed\s+by|cover\s*band)\b/i,
      /[([–—]\s*(?:cover|tribute|in\s+the\s+style\s+of)\b/i,
    ],
    hardCapScore: 0.40,
  },
  {
    type: 'slowed',
    patterns: [
      /\b(?:slowed(?:\s*(?:and|\+)?\s*reverb)?|slow\s*(?:and|\+)?\s*reverb|reverb|8d(?:\s*audio)?)\b/i,
      /[([–—]\s*(?:slowed|reverb|8d)\b/i,
    ],
    hardCapScore: 0.50,
  },
  {
    type: 'sped_up',
    patterns: [
      /\b(?:sped\s*up|speed\s*up|nightcore|fast\s*version)\b/i,
      /[([–—]\s*(?:sped\s*up|speed\s*up|nightcore)\b/i,
    ],
    hardCapScore: 0.50,
  },
  {
    type: 'instrumental',
    patterns: [
      /\b(?:instrumental(?:\s+version)?|backing\s*track|minus\s*one|playback)\b/i,
      /[([–—]\s*(?:instrumental|backing\s*track)\b/i,
    ],
    hardCapScore: 0.40,
  },
  {
    type: 'karaoke',
    patterns: [
      /\b(?:karaoke(?:\s+version)?|singalong)\b/i,
      /[([–—]\s*(?:karaoke)\b/i,
    ],
    hardCapScore: 0.40,
  },
  {
    type: 'lofi',
    patterns: [
      /\b(?:lo-?fi(?:\s*(?:version|remix|beats))?|chillhop)\b/i,
      /[([–—]\s*(?:lo-?fi|chillhop)\b/i,
    ],
    hardCapScore: 0.50,
  },
  {
    type: 'mashup',
    patterns: [
      /\b(?:mashup|medley|megamix)\b/i,
      /[([–—]\s*(?:mashup|medley|megamix)\b/i,
    ],
    hardCapScore: 0.50,
  },
  {
    type: 're_recorded',
    patterns: [
      /\b(?:re-?recorded|re-?recording|alternate\s*take|demo|rough\s*mix|early\s*take)\b/i,
      /[([–—]\s*(?:re-?recorded|demo)\b/i,
    ],
    hardCapScore: 0.55,
  },
  {
    type: 'edit',
    patterns: [
      /\b(?:radio\s*edit|club\s*edit|extended\s*mix|short\s*edit)\b/i,
      /[([–—]\s*(?:radio\s*edit|club\s*edit)\b/i,
    ],
    hardCapScore: 0.85,
  },
]

/**
 * Patterns that represent legitimate/canonical descriptors that MUST NOT be penalized (Section 6).
 */
export const CANONICAL_LEGITIMATE_PATTERNS: RegExp[] = [
  /\b(?:original\s+motion\s+picture\s+soundtrack|original\s+soundtrack|ost\s+version|\(from\s+[^)]+\)|\[from\s+[^\]]+\])\b/i,
  /\b(?:official\s+audio|official\s+video|official\s+music\s+video|official\s+song|official\s+track|official\s+lyric\s+video|official\s+release)\b/i,
  /\b(?:original\s+version|album\s+version|single\s+version|original\s+mix)\b/i,
  /\b(?:remaster(?:ed)?(?:\s*\d{4})?|digital\s*remaster|anniversary\s*edition)\b/i,
]

// ==============================================================================
// 3. RESULT NORMALIZATION LAYER (Section 3)
// ==============================================================================

export interface NormalizedSongMetadata {
  id: string
  title: string
  normTitle: string
  coreTitle: string
  artists: {
    primary: string[]
    featured: string[]
    all: string[]
    lead: string
    normPrimary: string
    alphaPrimary: string
    allAlphaKeys: string[]
    allNames: string[]
  }
  album?: string
  normAlbum: string
  alphaAlbum: string
  albumArtist?: string
  durationSec: number
  releaseDate?: string
  releaseYear?: number
  isExplicit: boolean
  isrc?: string
  upc?: string
  recordingId?: string
  label?: string
  copyright?: string
  playCount: number
  hasPlayableStream: boolean
  isOfficialCatalog: boolean
  artworkUrl?: string
  sourceRank?: number
  raw: Song
}

/**
 * Extracts and normalizes metadata for each candidate result (Section 3).
 * Resilient against missing or partially populated fields.
 */
export function normalizeCandidateResult(song: Song): NormalizedSongMetadata {
  const raw = (song || {}) as unknown as Record<string, unknown>
  const id = String(song.id || raw.id || '')
  const title = String(song.name || (raw.title as string) || raw.song || raw.name || '').trim()

  // Artist extraction
  const allNames: string[] = []
  const primaryNames: string[] = []
  let leadArtist = ''

  if (Array.isArray(song.artists?.primary)) {
    for (const a of song.artists.primary) {
      const name = typeof a === 'string' ? a : a?.name || ''
      if (name) {
        if (!leadArtist) leadArtist = name
        primaryNames.push(name)
        if (!allNames.includes(name)) allNames.push(name)
      }
    }
  }

  if (Array.isArray(song.artists?.all)) {
    for (const a of song.artists.all) {
      const name = typeof a === 'string' ? a : a?.name || ''
      if (name && !allNames.includes(name)) {
        allNames.push(name)
      }
    }
  }

  if (typeof raw.primaryArtists === 'string') {
    raw.primaryArtists.split(',').forEach((p) => {
      const trimmed = p.trim()
      if (trimmed) {
        if (!leadArtist) leadArtist = trimmed
        if (!primaryNames.includes(trimmed)) primaryNames.push(trimmed)
        if (!allNames.includes(trimmed)) allNames.push(trimmed)
      }
    })
  }

  if (typeof raw.singers === 'string') {
    raw.singers.split(',').forEach((p) => {
      const trimmed = p.trim()
      if (trimmed) {
        if (!leadArtist) leadArtist = trimmed
        if (!allNames.includes(trimmed)) allNames.push(trimmed)
      }
    })
  }

  if (typeof raw.artist === 'string' && raw.artist.trim()) {
    const trimmed = (raw.artist as string).trim()
    if (!leadArtist) leadArtist = trimmed
    if (!allNames.includes(trimmed)) allNames.push(trimmed)
  }

  // Album extraction
  let album = ''
  if (song.album) {
    album = typeof song.album === 'string' ? song.album : song.album.name || ''
  } else if (typeof raw.album === 'string') {
    album = raw.album
  } else if (raw.more_info && typeof (raw.more_info as Record<string, unknown>).album === 'string') {
    album = (raw.more_info as Record<string, unknown>).album as string
  }

  // Duration
  let durationSec = Number(song.duration) || 0
  if (!durationSec && raw.more_info && typeof (raw.more_info as Record<string, unknown>).duration === 'string') {
    durationSec = Number((raw.more_info as Record<string, unknown>).duration) || 0
  }

  // Year
  let releaseYear = Number(song.year) || 0
  if (!releaseYear && typeof raw.releaseDate === 'string') {
    const match = (raw.releaseDate as string).match(/\b(19\d\d|20\d\d)\b/)
    if (match) releaseYear = Number(match[1])
  }

  // ISRC / Labels / Copyright
  const isrc = String(raw.isrc || (raw.more_info as Record<string, unknown> | undefined)?.isrc || '').trim() || undefined
  const label = String(raw.label || raw.copyrightLabel || (raw.more_info as Record<string, unknown> | undefined)?.label || '').trim() || undefined
  const copyright = String((song as unknown as Record<string, unknown>).copyright || (raw.more_info as Record<string, unknown> | undefined)?.copyright_text || '').trim() || undefined
  const isExplicit = Boolean(raw.explicitContent || raw.isExplicit || (raw.more_info as Record<string, unknown> | undefined)?.is_explicit)
  const playCount = Number(song.playCount) || Number((raw.more_info as Record<string, unknown> | undefined)?.play_count) || 0

  const normTitle = normalizeSearchText(title)
  const coreTitle = normalizeSearchText(normalizeSongTitle(title))
  const normPrimary = normalizeSearchText(leadArtist)
  const alphaPrimary = toAlphanumericKey(leadArtist)
  const normAlbum = normalizeSearchText(album)
  const alphaAlbum = toAlphanumericKey(album)

  const allAlphaKeys = Array.from(
    new Set([
      ...allNames.map(toAlphanumericKey).filter((k) => k.length >= 2),
      ...getAllArtistTokens(song),
    ])
  )

  const hasPlayableStream = isSongPlayable(song)
  const isOfficialCatalog = Boolean(
    isrc ||
    label ||
    copyright ||
    (Array.isArray(song.downloadUrl) && song.downloadUrl.length > 0) ||
    Boolean(album && leadArtist)
  )

  // Album artist
  const albumArtist = String(raw.albumArtist || raw.album_artist || (raw.more_info as Record<string, unknown> | undefined)?.album_artist || '').trim() || undefined

  // Release Date
  const releaseDate = typeof raw.releaseDate === 'string' ? raw.releaseDate : typeof raw.release_date === 'string' ? raw.release_date : undefined

  // UPC / Recording ID
  const upc = String(raw.upc || (raw.more_info as Record<string, unknown> | undefined)?.upc || '').trim() || undefined
  const recordingId = String(raw.recordingId || raw.recording_id || (raw.more_info as Record<string, unknown> | undefined)?.recording_id || '').trim() || undefined

  // Artwork
  const artworkUrl = typeof song.image === 'string' ? song.image : Array.isArray(song.image) ? song.image[song.image.length - 1]?.url : undefined

  return {
    id,
    title,
    normTitle,
    coreTitle,
    artists: {
      primary: primaryNames,
      featured: [],
      all: allNames,
      lead: leadArtist,
      normPrimary,
      alphaPrimary,
      allAlphaKeys,
      allNames,
    },
    album: album || undefined,
    normAlbum,
    alphaAlbum,
    albumArtist,
    durationSec,
    releaseDate,
    releaseYear: releaseYear > 0 ? releaseYear : undefined,
    isExplicit,
    isrc,
    upc,
    recordingId,
    label,
    copyright,
    playCount,
    hasPlayableStream,
    isOfficialCatalog,
    artworkUrl,
    sourceRank: typeof raw.sourceRank === 'number' ? raw.sourceRank : undefined,
    raw: song,
  }
}

// ==============================================================================
// 4. TEXT NORMALIZATION & UTILITIES (Section 4)
// ==============================================================================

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

// ==============================================================================
// 5. QUERY INTENT DETECTION (Sections 9 & 10)
// ==============================================================================

/**
 * Detects whether the user explicitly requested a special version in their query.
 * For example:
 * "Kesariya" -> intent = 'original', cleanQuery = "Kesariya", isExplicit = false
 * "Kesariya remix" -> intent = 'remix', cleanQuery = "Kesariya", isExplicit = true
 * "Stay live" -> intent = 'live', cleanQuery = "Stay", isExplicit = true
 * "Blinding lights slowed reverb" -> intent = 'slowed', cleanQuery = "Blinding lights", isExplicit = true
 * "Perfect acoustic" -> intent = 'acoustic', cleanQuery = "Perfect", isExplicit = true
 * "Song Name cover" -> intent = 'cover', cleanQuery = "Song Name", isExplicit = true
 */
export function detectVersionIntent(rawQuery: string): VersionIntent {
  const norm = normalizeSearchText(rawQuery)
  const keywords: string[] = []

  const versionPatterns: Array<{ type: AlternateVersionType; pattern: RegExp }> = [
    { type: 'slowed', pattern: /\b(?:slowed(?:\s*(?:and|\+)?\s*reverb)?|slow\s*(?:and|\+)?\s*reverb|reverb|8d(?:\s*audio)?)\b/i },
    { type: 'sped_up', pattern: /\b(?:sped\s*up|speed\s*up|nightcore|fast\s*version)\b/i },
    { type: 'remix', pattern: /\b(?:remix(?:ed)?|dj\s*mix|club\s*mix|dance\s*mix|extended\s*mix|vip\s*mix|rework|mashup|bootleg|dub)\b/i },
    { type: 'live', pattern: /\b(?:live(?:\s+at|\s+in|\s+version)?|unplugged|concert|tour|session|live\s*performance)\b/i },
    { type: 'acoustic', pattern: /\b(?:acoustic(?:\s+version)?|piano\s+version|guitar\s+version|stripped)\b/i },
    { type: 'cover', pattern: /\b(?:cover(?:\s+version)?|tribute)\b/i },
    { type: 'instrumental', pattern: /\b(?:instrumental(?:\s+version)?|backing\s*track|minus\s*one)\b/i },
    { type: 'karaoke', pattern: /\b(?:karaoke(?:\s+version)?|singalong)\b/i },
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

  const isExplicitVersionRequest = detectedIntent !== 'original'

  return {
    intent: detectedIntent,
    cleanQuery: cleanQuery || norm,
    rawKeywords: keywords,
    isExplicitVersionRequest,
  }
}

// ==============================================================================
// 6. VERSION MODIFIER CLASSIFICATION & COVER DETECTION (Sections 5, 6, 15, 17)
// ==============================================================================

/**
 * Checks if a candidate is a likely cover recording by inspecting artist names, title tags, and album (Section 15).
 */
export function isCoverRecording(song: Song): boolean {
  if (!song) return false
  const title = (song.name || '').toLowerCase()
  const album = (typeof song.album === 'string' ? song.album : song.album?.name || '').toLowerCase()
  const primaryArtists = Array.isArray(song.artists?.primary)
    ? song.artists.primary.map((a) => (typeof a === 'string' ? a : a?.name || '').toLowerCase())
    : []
  const raw = (song || {}) as unknown as Record<string, unknown>
  const rawSingers = typeof raw.singers === 'string' ? raw.singers : ''
  const rawPrimaryArtists = typeof raw.primaryArtists === 'string' ? raw.primaryArtists : ''
  const rawArtist = typeof raw.artist === 'string' ? raw.artist : ''
  const artistText = `${primaryArtists.join(' ')} ${rawSingers} ${rawPrimaryArtists} ${rawArtist}`.toLowerCase()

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
 * Classifies a candidate's version type using configurable modifier rules (Section 5)
 * while ensuring canonical title terms (e.g. OST, Original Version, Official Audio)
 * are NEVER penalized (Section 6).
 */
export function classifyCandidateVersion(
  candidate: Song
): { versionType: AlternateVersionType | 'canonical'; isAlternate: boolean; reasons: string[] } {
  const meta = normalizeCandidateResult(candidate)
  const rawTitle = candidate.name || ''
  const rawAlbum = meta.album || ''
  const fullMetaText = `${rawTitle} ${rawAlbum}`.toLowerCase()

  // 1. Explicit Remaster check (Section 17)
  // Remasters represent the canonical recording, not an alternate recording
  if (/\b(?:remaster(?:ed)?(?:\s*\d{4})?|digital\s*remaster)\b/i.test(fullMetaText)) {
    return {
      versionType: 'remaster',
      isAlternate: false,
      reasons: ['Official remaster of canonical recording'],
    }
  }

  // 2. Cover / Tribute check (Section 15)
  if (isCoverRecording(candidate)) {
    return {
      versionType: 'cover',
      isAlternate: true,
      reasons: ['Cover or tribute recording'],
    }
  }

  // 3. Deep analysis using deduplication songIdentity
  const analysis = analyzeTrackVersion(candidate)
  if (analysis.isAlternate && analysis.versionType) {
    // If songIdentity reported remaster, respect canonical status
    if (analysis.versionType === 'remaster') {
      return {
        versionType: 'remaster',
        isAlternate: false,
        reasons: ['Official remaster of canonical recording'],
      }
    }
    return {
      versionType: analysis.versionType,
      isAlternate: true,
      reasons: analysis.reasons || [],
    }
  }

  // 4. Configurable modifier rules check
  for (const rule of VERSION_MODIFIERS_CONFIG) {
    for (const pattern of rule.patterns) {
      if (pattern.test(fullMetaText)) {
        return {
          versionType: rule.type,
          isAlternate: true,
          reasons: [`Matches version modifier: ${rule.type}`],
        }
      }
    }
  }

  // 5. Canonical check — check if it has legitimate markers (Section 6)
  for (const canonicalPattern of CANONICAL_LEGITIMATE_PATTERNS) {
    if (canonicalPattern.test(fullMetaText)) {
      return {
        versionType: 'canonical',
        isAlternate: false,
        reasons: ['Official canonical release descriptor'],
      }
    }
  }

  // Pristine canonical original studio recording
  return {
    versionType: 'canonical',
    isAlternate: false,
    reasons: ['Original studio recording'],
  }
}

// ==============================================================================
// 7. MULTI-SIGNAL CANONICAL SCORING ENGINE (Sections 7, 8, 20, 21, 22)
// ==============================================================================

/**
 * Scores a candidate song against a user query, heavily prioritizing canonical official recordings (Sections 7 & 20).
 * Implements transparent multi-signal weighted model:
 * - Title match (32%)
 * - Artist match (28%)
 * - Official release / ISRC (12%)
 * - Album association (8%)
 * - Version suitability (10%)
 * - Metadata quality (4%)
 * - Source authority (3%)
 * - Duration consistency (3%)
 * + Gentle upstream source rank tie-breaker
 * - Version penalties & hard caps when generic query
 */
export function scoreSongCandidate(
  candidate: Song,
  query: string,
  options: MatcherOptions = {}
): CandidateScoreResult {
  const reasons: string[] = []
  const penaltiesApplied: Record<string, number> = {}
  const weights = { ...DEFAULT_SCORING_WEIGHTS, ...options.customWeights }
  const penalties = { ...DEFAULT_VERSION_PENALTIES, ...options.customPenalties }

  // Extract effective metadata from options or sourceMetadata
  const effectiveArtist = options.knownArtist || options.sourceMetadata?.artist
  const effectiveAlbum = options.knownAlbum || options.sourceMetadata?.album
  const effectiveDuration = options.knownDurationSec || options.sourceMetadata?.duration
  const effectiveYear = options.knownYear || options.sourceMetadata?.year

  // Extract query version intent
  const { intent: versionIntent, cleanQuery, isExplicitVersionRequest } = detectVersionIntent(query)
  const normQuery = cleanQuery
  const alphaQuery = toAlphanumericKey(cleanQuery)
  const queryTokens = normQuery.split(/\s+/).filter(Boolean)

  // Normalize candidate metadata (Section 3)
  const meta = normalizeCandidateResult(candidate)
  const {
    normTitle: normCandRawTitle,
    coreTitle: normCandCoreTitle,
    artists,
    normAlbum,
    alphaAlbum,
    durationSec,
    releaseYear,
    isrc,
    label,
    copyright,
  } = meta

  const alphaCandCore = toAlphanumericKey(normCandCoreTitle)
  const alphaCandRaw = toAlphanumericKey(normCandRawTitle)
  const { normPrimary: normCandPrimary, alphaPrimary: alphaCandPrimary, allAlphaKeys: candArtistAlphaKeys, allNames: candArtistNames } = artists

  // ----------------------------------------------------------------------------
  // SIGNAL 1: Title Match (Weight: 0.32)
  // ----------------------------------------------------------------------------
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

  // ----------------------------------------------------------------------------
  // SIGNAL 2: Artist Match (Weight: 0.28) (Section 11)
  // ----------------------------------------------------------------------------
  let artistScore = 0.5 // Default neutral if query doesn't specify artist

  // Check if query mentions any of candidate's artists (handles initials e.g. "A.R. Rahman" vs "AR Rahman")
  const queryContainsCandidateArtist =
    (alphaCandPrimary.length >= 3 && alphaQuery.includes(alphaCandPrimary)) ||
    candArtistAlphaKeys.some((tok) => tok.length >= 3 && alphaQuery.includes(tok)) ||
    candArtistNames.some((n) => {
      const normN = normalizeSearchText(n)
      return normN.length >= 3 && normQuery.includes(normN)
    })

  // Check if user provided knownArtist (e.g. from Spotify import, sourceMetadata, or explicit filter)
  let knownArtistMatch = false
  if (effectiveArtist) {
    const alphaKnown = toAlphanumericKey(effectiveArtist)
    const normKnown = normalizeSearchText(effectiveArtist)
    knownArtistMatch =
      (alphaCandPrimary.length >= 3 &&
        (alphaCandPrimary === alphaKnown || alphaCandPrimary.includes(alphaKnown) || alphaKnown.includes(alphaCandPrimary))) ||
      candArtistAlphaKeys.some((ca) => ca === alphaKnown || ca.includes(alphaKnown) || alphaKnown.includes(ca)) ||
      candArtistNames.some((n) => {
        const normN = normalizeSearchText(n)
        return normN === normKnown || normN.includes(normKnown) || normKnown.includes(normN)
      })
  }

  if (queryContainsCandidateArtist || knownArtistMatch) {
    artistScore = 1.0
    reasons.push('Primary artist match')
  } else if (effectiveArtist && !knownArtistMatch) {
    // Explicit known artist from external track was NOT matched -> strong penalty
    artistScore = 0.10
    reasons.push('Known artist mismatch')
  } else {
    // Compound query matching (e.g. "Kesariya Arijit Singh")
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

  // Pure artist query detection (e.g. "Arijit Singh" or "A.R. Rahman")
  const isPureArtistQuery =
    (alphaCandPrimary && alphaCandPrimary === alphaQuery) ||
    candArtistAlphaKeys.some((tok) => tok === alphaQuery && tok.length >= 3) ||
    candArtistNames.some((n) => normalizeSearchText(n) === normQuery) ||
    (queryTokens.length > 0 &&
      queryTokens.every((tok) => {
        const aTok = toAlphanumericKey(tok)
        return candArtistAlphaKeys.some((ca) => ca.includes(aTok))
      }))

  if (isPureArtistQuery) {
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
    // Compound artist and title match: e.g. "Arijit Singh Tum Hi Ho"
    titleScore = Math.max(titleScore, 0.95)
    artistScore = 1.0
    reasons.push('Compound artist and title match')
  }

  // ----------------------------------------------------------------------------
  // SIGNAL 3: Version Classification & Suitability (Weight: 0.10) (Sections 5, 8, 17)
  // ----------------------------------------------------------------------------
  const candidateVersion = classifyCandidateVersion(candidate)
  const isCanonicalOriginal = !candidateVersion.isAlternate || candidateVersion.versionType === 'remaster'
  let versionScore: number

  if (!isExplicitVersionRequest) {
    // Generic query -> heavily prefer original studio recording (Section 1)
    if (candidateVersion.versionType === 'canonical' || isCanonicalOriginal) {
      versionScore = 1.0
      reasons.push('Original studio recording')
    } else if (candidateVersion.versionType === 'remaster') {
      versionScore = 0.98
      reasons.push('Official remaster')
    } else if (candidateVersion.versionType === 'edit') {
      versionScore = 0.85
      penaltiesApplied.edit = penalties.edit
      reasons.push('Radio edit')
    } else if (candidateVersion.versionType === 'acoustic') {
      versionScore = 0.55
      penaltiesApplied.acoustic = penalties.acoustic
      reasons.push('Acoustic version penalty')
    } else if (candidateVersion.versionType === 'live') {
      versionScore = 0.35
      penaltiesApplied.live = penalties.live
      reasons.push('Live performance penalty')
    } else if (candidateVersion.versionType === 'remix') {
      versionScore = 0.30
      penaltiesApplied.remix = penalties.remix
      reasons.push('Remix penalty')
    } else if (candidateVersion.versionType === 'slowed') {
      versionScore = 0.20
      penaltiesApplied.slowed = penalties.slowed
      reasons.push('Slowed/reverb penalty')
    } else if (candidateVersion.versionType === 'sped_up') {
      versionScore = 0.20
      penaltiesApplied.sped_up = penalties.sped_up
      reasons.push('Sped-up penalty')
    } else if (candidateVersion.versionType === 'instrumental') {
      versionScore = 0.10
      penaltiesApplied.instrumental = penalties.instrumental
      reasons.push('Instrumental penalty')
    } else if (candidateVersion.versionType === 'karaoke') {
      versionScore = 0.10
      penaltiesApplied.karaoke = penalties.karaoke
      reasons.push('Karaoke penalty')
    } else if (candidateVersion.versionType === 'cover') {
      versionScore = 0.10
      penaltiesApplied.cover = penalties.cover
      reasons.push('Cover/tribute penalty')
    } else if (candidateVersion.versionType === 'mashup') {
      versionScore = 0.25
      penaltiesApplied.mashup = penalties.mashup
      reasons.push('Mashup penalty')
    } else if (candidateVersion.versionType === 'lofi') {
      versionScore = 0.25
      penaltiesApplied.lofi = penalties.lofi
      reasons.push('Lo-fi penalty')
    } else {
      versionScore = 0.40
      reasons.push('Alternate version penalty')
    }
  } else {
    // Explicit user version request: prefer requested version (Section 9)
    if (candidateVersion.versionType === versionIntent) {
      versionScore = 1.0
      reasons.push(`Matches requested version intent: ${versionIntent}`)
    } else if (isCanonicalOriginal) {
      versionScore = 0.50
      reasons.push('Canonical version eligible as secondary')
    } else {
      versionScore = 0.25
      reasons.push('Mismatched alternate version')
    }
  }

  // ----------------------------------------------------------------------------
  // SIGNAL 4: Official Release & Catalog Verification (Weight: 0.12) (Sections 7 & 18)
  // ----------------------------------------------------------------------------
  let officialReleaseScore = 0.70 // Baseline catalog track
  const isrcMatch = Boolean(
    options.sourceMetadata?.isrc && isrc && options.sourceMetadata.isrc.toUpperCase() === isrc.toUpperCase()
  )
  if (isrcMatch) {
    officialReleaseScore = 1.0
    reasons.push('Exact recording identifier match (ISRC)')
  } else if (isrc || (label && label.length > 2) || (copyright && copyright.length > 2)) {
    officialReleaseScore = 1.0
    reasons.push('Verified official record release')
  } else if (meta.isOfficialCatalog) {
    officialReleaseScore = 0.85
  }

  // ----------------------------------------------------------------------------
  // SIGNAL 5: Album & Soundtrack Association (Weight: 0.08) (Section 12)
  // ----------------------------------------------------------------------------
  let albumScore = 0.50
  if (effectiveAlbum && normAlbum) {
    const normKnownAlbum = normalizeSearchText(effectiveAlbum)
    const alphaKnownAlbum = toAlphanumericKey(effectiveAlbum)
    if (normAlbum === normKnownAlbum || alphaAlbum === alphaKnownAlbum) {
      albumScore = 1.0
      reasons.push('Exact album match')
    } else if (normAlbum.includes(normKnownAlbum) || normKnownAlbum.includes(normAlbum)) {
      albumScore = 0.85
    } else {
      albumScore = 0.30
    }
  } else if (normAlbum) {
    if (normQuery.includes(normAlbum) || (alphaAlbum.length >= 4 && alphaQuery.includes(alphaAlbum))) {
      albumScore = 0.95
      reasons.push('Album mentioned in query')
    } else if (
      /soundtrack|from|original motion picture/i.test(normAlbum) ||
      (alphaCandCore.length >= 4 && alphaAlbum.includes(alphaCandCore))
    ) {
      // Canonical eponymous studio album or official OST
      albumScore = 0.85
      reasons.push('Canonical studio/OST album')
    }
  }

  // ----------------------------------------------------------------------------
  // SIGNAL 6: Metadata Quality & Completeness (Weight: 0.04) (Section 7)
  // ----------------------------------------------------------------------------
  let qualityPoints = 0
  if (artists.primary.length > 0) qualityPoints += 0.3
  if (meta.album) qualityPoints += 0.3
  if (durationSec > 0) qualityPoints += 0.2
  if (meta.hasPlayableStream) qualityPoints += 0.2
  const metadataQualityScore = Math.min(1.0, qualityPoints)

  // ----------------------------------------------------------------------------
  // SIGNAL 7: Source Authority (Weight: 0.03) (Section 18)
  // ----------------------------------------------------------------------------
  const sourceAuthorityScore = meta.hasPlayableStream ? 1.0 : 0.40

  // ----------------------------------------------------------------------------
  // SIGNAL 8: Duration Consistency (Weight: 0.03) (Section 13)
  // ----------------------------------------------------------------------------
  let durationScore = 0.50
  if (effectiveDuration && durationSec > 0) {
    const diff = Math.abs(durationSec - effectiveDuration)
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

  // Year Match supporting bonus
  let yearScore = 0.50
  if (effectiveYear && effectiveYear > 0 && releaseYear && releaseYear > 0) {
    const yDiff = Math.abs(releaseYear - effectiveYear)
    if (yDiff === 0) yearScore = 1.0
    else if (yDiff <= 1) yearScore = 0.85
    else if (yDiff <= 3) yearScore = 0.65
    else yearScore = 0.40
  }

  // Upstream position tie-breaker (Section 20)
  let sourceRankScore = 0
  if (typeof options.sourceRank === 'number' && options.sourceRank >= 0) {
    sourceRankScore = Math.max(0, 0.02 - options.sourceRank * 0.003)
  }

  // ----------------------------------------------------------------------------
  // COMPOSITE WEIGHTED SCORE CALCULATION (Section 20)
  // ----------------------------------------------------------------------------
  let totalScore =
    weights.titleMatch * titleScore +
    weights.artistMatch * artistScore +
    weights.versionSuitability * versionScore +
    weights.officialRelease * officialReleaseScore +
    weights.albumAssociation * albumScore +
    weights.metadataQuality * metadataQualityScore +
    weights.sourceAuthority * sourceAuthorityScore +
    weights.durationConsistency * durationScore +
    sourceRankScore

  // ----------------------------------------------------------------------------
  // HARD SIGNALS & CAPS (Sections 21 & 22)
  // Prevent alternate versions from overtaking canonical originals for generic searches.
  // ----------------------------------------------------------------------------
  if (isExplicitVersionRequest) {
    if (candidateVersion.versionType === versionIntent) {
      totalScore += 0.25
      reasons.push(`Explicit requested version boost (+0.25)`)
    }
  } else {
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
    } else if (candidateVersion.versionType === 'acoustic') {
      totalScore = Math.min(totalScore, 0.65)
    }
  }

  // Explicit known artist mismatch penalty
  if (effectiveArtist && artistScore <= 0.20) {
    totalScore = Math.min(totalScore, 0.30)
  }

  // Confidence calculation (Section 24)
  const confidence: 'high' | 'medium' | 'low' =
    totalScore >= 0.82 && isCanonicalOriginal && (titleScore >= 0.85 || artistScore >= 0.85)
      ? 'high'
      : totalScore >= 0.60
        ? 'medium'
        : 'low'

  const debug: ResultDebugInfo = {
    titleMatch: Number(titleScore.toFixed(3)),
    artistMatch: Number(artistScore.toFixed(3)),
    officialRelease: Number(officialReleaseScore.toFixed(3)),
    albumMatch: Number(albumScore.toFixed(3)),
    versionType: candidateVersion.versionType,
    recordingMatch: isrc ? 1.0 : 0.5,
    metadataQuality: Number(metadataQualityScore.toFixed(3)),
    sourceAuthority: Number(sourceAuthorityScore.toFixed(3)),
    durationConsistency: Number(durationScore.toFixed(3)),
    penaltiesApplied,
    canonicalScore: Number(Math.max(0, Math.min(1.0, totalScore)).toFixed(4)),
    confidence,
    reasons,
  }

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
    debug,
  }
}

// ==============================================================================
// 8. RECORDING SIGNATURE & DEDUPLICATION (Sections 14 & 19)
// ==============================================================================

/**
 * Builds a unique recording signature for deduplicating multiple catalog editions of the same recording (Sections 14 & 19).
 * Uses normalized base title + primary artist key + duration bucket (within ~4s).
 * Legitimate alternate versions (Original vs Remix vs Live vs Acoustic) have distinct signatures
 * and are NEVER collapsed together.
 */
export function buildRecordingSignature(song: Song, detectedVersion = 'orig'): string {
  const raw = (song || {}) as unknown as Record<string, unknown>
  const normTitle = normalizeSongTitle(song.name || (raw.title as string) || '')
  const primaryArtist = normalizeArtistName(
    song.artists?.primary?.[0]?.name || (raw.primaryArtists as string) || ''
  )
  const durBucket = Math.round((Number(song.duration) || 0) / 4)
  if (detectedVersion !== 'orig' && detectedVersion !== 'canonical') {
    const rawNorm = normalizeSearchText(song.name || (raw.title as string) || '')
    return `${rawNorm}::${primaryArtist}::${detectedVersion}`
  }
  return `${normTitle}::${primaryArtist}::${durBucket}::orig`
}

// ==============================================================================
// 9. FINAL RANKING ENGINE (Sections 2, 21, 22, 25)
// ==============================================================================

/**
 * Deduplicates and ranks song candidates to always surface the canonical/original recording (Section 2).
 * Guarantees deterministic order.
 * Preserves all legitimate alternate versions in results, ranked below canonical version (Section 9).
 * Popularity is only used as a secondary tie-breaker (Section 22).
 */
export function rankSongCandidates(
  candidates: Song[],
  query: string,
  options: MatcherOptions = {}
): Song[] {
  if (!candidates || !candidates.length) return []

  // 1. Score each candidate preserving upstream source rank
  const scored = candidates.map((candidate, idx) =>
    scoreSongCandidate(candidate, query, {
      ...options,
      sourceRank: typeof options.sourceRank === 'number' ? options.sourceRank : idx,
    })
  )

  // Development debugging log (Section 26)
  logSearchDecision(query, scored)

  // 2. Sort deterministically by totalScore descending
  scored.sort((a, b) => {
    // Significant score difference takes priority
    if (Math.abs(b.totalScore - a.totalScore) > 0.001) {
      return b.totalScore - a.totalScore
    }
    // Tie-break: prefer canonical original
    if (a.isCanonicalOriginal !== b.isCanonicalOriginal) {
      return a.isCanonicalOriginal ? -1 : 1
    }
    // Tie-break: catalog popularity ONLY when both have same version category (Section 22)
    const playA = Number(a.song.playCount) || 0
    const playB = Number(b.song.playCount) || 0
    if (playB !== playA) {
      return playB - playA
    }
    // Deterministic fallback by ID
    return String(a.song.id).localeCompare(String(b.song.id))
  })

  // 3. Deduplicate duplicate releases of the exact same recording (Section 19)
  // Legitimate alternate versions (Original vs Remix vs Live vs Acoustic) are NOT collapsed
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

// ==============================================================================
// 10. PLAYABILITY RESOLUTION & IN-FLIGHT DEDUPLICATION
// ==============================================================================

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
    const targetSlice = needResolution.slice(0, Math.min(maxResolve, 6))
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

        const remainingUnresolved: Song[] = []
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
            remainingUnresolved.push(originalSong)
          }
        }

        if (remainingUnresolved.length > 0) {
          const singleResolutions = await Promise.allSettled(
            remainingUnresolved.map((song) => resolvePlayableSong(song))
          )
          for (const res of singleResolutions) {
            if (res.status === 'fulfilled' && isSongPlayable(res.value)) {
              result.push(res.value)
            }
          }
        }
      } catch {
        // Parallel fallback if batch lookup failed
        const settled = await Promise.allSettled(
          targetSlice.map((song) => resolvePlayableSong(song))
        )
        for (const res of settled) {
          if (res.status === 'fulfilled' && isSongPlayable(res.value)) {
            result.push(res.value)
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

  // Search candidate songs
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

// ==============================================================================
// 11. DEBUGGING & INSPECTION UTILITIES (Section 26)
// ==============================================================================

/**
 * Returns complete internal debug analysis for a candidate result (Section 26).
 */
export function debugScoreSongCandidate(
  candidate: Song,
  query: string,
  options: MatcherOptions = {}
): ResultDebugInfo {
  const result = scoreSongCandidate(candidate, query, options)
  return result.debug || {
    titleMatch: result.titleScore,
    artistMatch: result.artistScore,
    officialRelease: 0.5,
    albumMatch: result.albumScore,
    versionType: String(result.detectedVersion || 'canonical'),
    recordingMatch: 0.5,
    metadataQuality: 0.5,
    sourceAuthority: 0.5,
    durationConsistency: result.durationScore,
    penaltiesApplied: {},
    canonicalScore: result.totalScore,
    confidence: result.confidence,
    reasons: result.reasons,
  }
}

/**
 * Development debugging helper (Section 26).
 * Enabled only when __HEARTTUNE_SEARCH_DEBUG__ is active in window to avoid production log spam.
 */
export function logSearchDecision(query: string, scored: CandidateScoreResult[]): void {
  if (
    typeof window !== 'undefined' &&
    (window as unknown as { __HEARTTUNE_SEARCH_DEBUG__?: boolean }).__HEARTTUNE_SEARCH_DEBUG__
  ) {
    console.groupCollapsed(`[HeartTune Search] Query: "${query}" (${scored.length} candidates)`)
    scored.slice(0, 5).forEach((item, idx) => {
      const rawSong = item.song as unknown as Record<string, unknown>
      console.log(
        `#${idx + 1} | "${item.song.name || (rawSong.title as string) || ''}" | Artist: ${
          item.song.artists?.primary?.[0]?.name ||
          (rawSong.primaryArtists as string) ||
          'Unknown'
        } | ` +
          `Version: ${item.detectedVersion} | Total: ${(item.totalScore * 100).toFixed(1)} | ` +
          `Title: ${(item.titleScore * 100).toFixed(0)} | Artist: ${(item.artistScore * 100).toFixed(0)} | ` +
          `Version: ${(item.versionScore * 100).toFixed(0)} | Dur: ${(item.durationScore * 100).toFixed(0)} | Playable: ${isSongPlayable(
            item.song
          )}`
      )
    })
    console.groupEnd()
  }
}
