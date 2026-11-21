import type { TrackLyricsQuery } from './types'

// Version tags that identify distinct audio recordings/editions
export const VERSION_PATTERNS = [
  /\b(?:live|in concert|unplugged)\b/i,
  /\b(?:acoustic|stripped|unplugged|piano version|orchestral)\b/i,
  /\b(?:remix|club mix|extended mix|vip mix|dub mix|radio edit|dj edit)\b/i,
  /\b(?:sped up|speed up|nightcore)\b/i,
  /\b(?:slowed|slowed\s*\+\s*reverb|reverb)\b/i,
  /\b(?:instrumental|karaoke|backing track)\b/i,
  /\b(?:cover|tribute)\b/i,
  /\b(?:demo|session|alt take|alternate take)\b/i,
  /\b(?:extended|bonus track)\b/i,
]

export interface VersionInfo {
  isLive: boolean
  isAcoustic: boolean
  isRemix: boolean
  isSpedUp: boolean
  isSlowed: boolean
  isInstrumental: boolean
  isCover: boolean
  isDemo: boolean
  isExtended: boolean
  rawTag?: string
}

export function extractVersionInfo(title: string): VersionInfo {
  const lower = title.toLowerCase()
  return {
    isLive: /\b(?:live|in concert)\b/i.test(lower),
    isAcoustic: /\b(?:acoustic|stripped|piano version|orchestral)\b/i.test(lower),
    isRemix: /\b(?:remix|club mix|extended mix|vip mix|dub mix|radio edit|dj edit)\b/i.test(lower),
    isSpedUp: /\b(?:sped up|speed up|nightcore)\b/i.test(lower),
    isSlowed: /\b(?:slowed|reverb)\b/i.test(lower),
    isInstrumental: /\b(?:instrumental|karaoke|backing track)\b/i.test(lower),
    isCover: /\b(?:cover|tribute)\b/i.test(lower),
    isDemo: /\b(?:demo|session|alt take)\b/i.test(lower),
    isExtended: /\b(?:extended|bonus track)\b/i.test(lower),
  }
}

/**
 * Normalizes text for comparison without stripping essential version tokens.
 * Handles Unicode normalization, quotation marks, common punctuation, and redundant whitespace.
 */
export function normalizeForSearch(text: string): string {
  if (!text) return ''
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // remove diacritics
    .replace(/['"“”‘’`]/g, '') // remove quotation marks
    .replace(/\s+/g, ' ') // collapse whitespace
    .trim()
}

/**
 * Strips featuring artist notations while preserving version info.
 * E.g. "Song (feat. Artist B) [Live]" -> "Song [Live]"
 */
export function cleanFeaturingArtists(text: string): string {
  return text
    .replace(/\s*\((?:feat\.?|ft\.?|featuring)\s+[^)]+\)/gi, '')
    .replace(/\s*\[(?:feat\.?|ft\.?|featuring)\s+[^\]]+\]/gi, '')
    .trim()
}

/**
 * Strips soundtrack and film notations while preserving version info.
 * E.g. "Song (From \"Petta\")" -> "Song"
 * E.g. "Song (Original Motion Picture Soundtrack)" -> "Song"
 * E.g. "Song [From \"Petta\"]" -> "Song"
 * E.g. "Song - From \"Petta\"" -> "Song"
 */
export function cleanSoundtrackTags(text: string): string {
  if (!text) return ''
  return text
    .replace(/\s*\((?:from\s+[^)]+|original\s+motion\s+picture\s+soundtrack|soundtrack(?:\s+version)?|ost)[^)]*\)/gi, '')
    .replace(/\s*\[(?:from\s+[^\]]+|original\s+motion\s+picture\s+soundtrack|soundtrack(?:\s+version)?|ost)[^\]]*\]/gi, '')
    .replace(/\s*[-–—]\s*(?:from\s+.*|ost.*)$/gi, '')
    .replace(/\s*[([]\s*(?:official\s*(?:video|audio|music\s*video|lyric\s*video)?|video\s*song|lyric(?:s)?\s*video|audio|full\s*song|video|lyrical(?:\s*video)?)\s*[)\]]/gi, '')
    .replace(/\s*[([]\s*(?:tamil|telugu|hindi|malayalam|kannada|punjabi|marathi|bengali|bhojpuri|gujarati|urdu|english)\s*[)\]]/gi, '')
    .replace(/\s*[([]\s*(?:\d{4}\s*remaster(?:ed)?|remaster(?:ed)?(?:\s*\d{4})?)\s*[)\]]/gi, '')
    .replace(/\s*[-–—]\s*(?:tamil|telugu|hindi|malayalam|kannada|punjabi|audio|video|lyric.*)$/gi, '')
    .trim()
}

/**
 * Extracts movie/soundtrack name from title if present.
 * E.g. "Song (From \"Petta\")" -> "Petta"
 */
export function extractSoundtrackMovie(text: string): string | null {
  if (!text) return null
  const match = text.match(/(?:from\s+["'“]([^"'”]+)["'”]|from\s+([A-Za-z0-9\s]+?)(?:\)|\]|$))/i)
  if (match) {
    const movie = (match[1] || match[2] || '').trim()
    return movie.length > 0 ? movie : null
  }
  return null
}


export interface CandidateResult {
  id?: number | string
  trackName: string
  artistName: string
  albumName?: string
  duration?: number // in seconds
  plainLyrics?: string | null
  syncedLyrics?: string | null
  hasWordSync?: boolean | null
  lyricsfile?: string | null
  isrc?: string | null
}

export interface MatchScoreResult {
  candidate: CandidateResult
  score: number // 0 to 100
  reasons: string[]
  isAcceptable: boolean
}

/**
 * Calculates a match confidence score between the current playing track and a lyrics provider candidate.
 * Strictly verifies version matching, duration alignment, artist, and title.
 */
export function scoreCandidateMatch(
  query: TrackLyricsQuery,
  candidate: CandidateResult
): MatchScoreResult {
  let score = 0
  const reasons: string[] = []

  // 1. ISRC exact match (Highest Priority)
  if (query.isrc && candidate.isrc && query.isrc.trim().toUpperCase() === candidate.isrc.trim().toUpperCase()) {
    score += 80
    reasons.push('Exact ISRC match (+80)')
  }

  const queryTitleNorm = normalizeForSearch(query.name).toLowerCase()
  const candTitleNorm = normalizeForSearch(candidate.trackName).toLowerCase()

  const queryTitleClean = cleanSoundtrackTags(cleanFeaturingArtists(queryTitleNorm))
  const candTitleClean = cleanSoundtrackTags(cleanFeaturingArtists(candTitleNorm))

  // 2. Title matching
  if (queryTitleClean === candTitleClean) {
    score += 40
    reasons.push('Exact title match (+40)')
  } else if (candTitleClean.includes(queryTitleClean) || queryTitleClean.includes(candTitleClean)) {
    score += 25
    reasons.push('Partial title match (+25)')
  } else {
    // Check word intersection
    const qWords = new Set(queryTitleClean.split(/\s+/).filter(w => w.length > 2))
    const cWords = new Set(candTitleClean.split(/\s+/).filter(w => w.length > 2))
    let commonWords = 0
    qWords.forEach(w => { if (cWords.has(w)) commonWords++ })
    if (qWords.size > 0 && commonWords / qWords.size >= 0.6) {
      score += 15
      reasons.push('Word overlap title match (+15)')
    } else {
      score -= 30
      reasons.push('Title mismatch (-30)')
    }
  }

  // 2.5 Soundtrack / Album matching
  const queryMovie = extractSoundtrackMovie(query.name)?.toLowerCase()
  const queryAlbumNorm = normalizeForSearch(query.albumName || '').toLowerCase()
  const candAlbumNorm = normalizeForSearch(candidate.albumName || '').toLowerCase()

  const hasSoundtrackAlignment = Boolean(
    (queryMovie && candAlbumNorm && (candAlbumNorm.includes(queryMovie) || queryMovie.includes(candAlbumNorm))) ||
    (queryAlbumNorm && candAlbumNorm && (candAlbumNorm === queryAlbumNorm || candAlbumNorm.includes(queryAlbumNorm) || queryAlbumNorm.includes(candAlbumNorm)))
  )

  if (hasSoundtrackAlignment) {
    score += 20
    reasons.push('Soundtrack / album match (+20)')
  }

  // 3. Artist matching
  const queryArtistNorm = normalizeForSearch(query.artistName).toLowerCase()
  const candArtistNorm = normalizeForSearch(candidate.artistName).toLowerCase()

  if (queryArtistNorm && candArtistNorm) {
    if (queryArtistNorm === candArtistNorm) {
      score += 30
      reasons.push('Exact artist match (+30)')
    } else if (queryArtistNorm.includes(candArtistNorm) || candArtistNorm.includes(queryArtistNorm)) {
      score += 20
      reasons.push('Substring artist match (+20)')
    } else {
      // Split comma / feat / &
      const qArtists = queryArtistNorm.split(/[,&/]|feat\.?|ft\.?/).map(a => a.trim())
      const cArtists = candArtistNorm.split(/[,&/]|feat\.?|ft\.?/).map(a => a.trim())
      const matched = qArtists.some(qa => cArtists.some(ca => qa && ca && (qa.includes(ca) || ca.includes(qa))))
      if (matched) {
        score += 15
        reasons.push('Multi-artist overlap (+15)')
      } else if (
        hasSoundtrackAlignment ||
        (queryTitleClean === candTitleClean && query.duration && candidate.duration && Math.abs(query.duration - candidate.duration) <= 3)
      ) {
        // In film soundtracks, composer vs playback singer frequently diverge on streaming platforms
        score -= 5
        reasons.push('Soundtrack composer/playback singer divergence (-5)')
      } else {
        score -= 25
        reasons.push('Artist mismatch (-25)')
      }
    }
  }

  // 4. Version Awareness
  const queryVer = extractVersionInfo(query.name)
  const candVer = extractVersionInfo(candidate.trackName)

  let versionMismatch = false
  if (queryVer.isLive !== candVer.isLive) {
    versionMismatch = true
    reasons.push('Live version mismatch (-40)')
  }
  if (queryVer.isAcoustic !== candVer.isAcoustic) {
    versionMismatch = true
    reasons.push('Acoustic version mismatch (-40)')
  }
  if (queryVer.isRemix !== candVer.isRemix) {
    versionMismatch = true
    reasons.push('Remix version mismatch (-40)')
  }
  if (queryVer.isInstrumental !== candVer.isInstrumental) {
    versionMismatch = true
    reasons.push('Instrumental version mismatch (-40)')
  }
  if (queryVer.isSpedUp !== candVer.isSpedUp || queryVer.isSlowed !== candVer.isSlowed) {
    versionMismatch = true
    reasons.push('Tempo modification mismatch (-40)')
  }

  if (versionMismatch) {
    score -= 40
  } else if (
    (queryVer.isLive && candVer.isLive) ||
    (queryVer.isRemix && candVer.isRemix) ||
    (queryVer.isAcoustic && candVer.isAcoustic)
  ) {
    score += 15
    reasons.push('Matching specific audio version (+15)')
  }

  // 5. Duration verification (Critical for audio sync!)
  if (query.duration && candidate.duration && candidate.duration > 0) {
    const diff = Math.abs(query.duration - candidate.duration)
    if (diff <= 3) {
      score += 20
      reasons.push(`Duration match within ${diff.toFixed(1)}s (+20)`)
    } else if (diff <= 8) {
      score += 10
      reasons.push(`Duration close within ${diff.toFixed(1)}s (+10)`)
    } else if (diff > 25) {
      score -= 35
      reasons.push(`Duration divergence >25s (-35)`)
    }
  }

  // 6. Bonus for synchronized lyrics availability
  if (candidate.syncedLyrics && candidate.syncedLyrics.trim().length > 0) {
    score += 25
    reasons.push('Synced lyrics available (+25)')
  }

  // Acceptance threshold: minimum 50 points
  const isAcceptable = score >= 50

  return {
    candidate,
    score,
    reasons,
    isAcceptable,
  }
}

/**
 * Filters and finds the best matching candidate from an array of provider results.
 */
export function findBestCandidate(
  query: TrackLyricsQuery,
  candidates: CandidateResult[]
): MatchScoreResult | null {
  if (!candidates || candidates.length === 0) return null

  const scored = candidates
    .map(c => scoreCandidateMatch(query, c))
    .filter(r => r.isAcceptable)
    .sort((a, b) => b.score - a.score)

  return scored[0] || null
}
