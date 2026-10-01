import type { Song } from '../../../types'

export type AlternateVersionType =
  | 'remix'
  | 'live'
  | 'acoustic'
  | 'cover'
  | 'slowed'
  | 'sped_up'
  | 'instrumental'
  | 'karaoke'
  | 'lofi'
  | 'edit'
  | 'extended'
  | 'dj_mix'
  | 'mashup'
  | 'medley'
  | 'tribute'
  | 'unplugged'
  | 'dub'
  | 'reprise'
  | 'remaster'
  | 're_recorded'
  | 'other_alternate'

export interface VersionAnalysis {
  isAlternate: boolean
  versionType?: AlternateVersionType
  originalityScore: number // 1.0 (original studio recording) down to 0.1 (karaoke/cover)
  reasons: string[]
}

/**
 * Decodes standard HTML entities commonly found in catalog metadata.
 */
function decodeEntities(value: string): string {
  if (!value) return ''
  return value
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/<[^>]+>/g, ' ')
}

/**
 * Normalizes a song title to its canonical core by stripping version tags,
 * soundtrack descriptors, bracketed annotations, and feature credits,
 * without over-normalizing genuinely distinct song titles.
 */
export function normalizeSongTitle(title: string): string {
  if (!title) return ''

  let clean = decodeEntities(title).toLowerCase()

  // 1. Remove bracketed / parenthetical descriptors:
  // (From "Movie"), (Original Motion Picture Soundtrack), (feat. ...), (Remix), etc.
  clean = clean.replace(
    /\((?:from\s+[^)]+|original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|feat\.?[^)]+|ft\.?[^)]+|remix(?:\s+(?:version|mix))?|live(?:\s+[^)]*)?|acoustic(?:\s+version)?|cover(?:\s+version)?|instrumental(?:\s+version)?|karaoke(?:\s+version)?|slowed(?:\s*\+\s*reverb)?|sped\s*up|speed\s*up|lo-?fi(?:\s+version)?|radio\s*edit|extended(?:\s*mix)?|remaster(?:ed)?(?:\s*\d{4})?|deluxe(?:\s+edition)?|bonus\s*track|version|reprise|dub|mashup|unplugged|tribute(?:\s+to\s+[^)]*)?)\)/gi,
    ' '
  )

  clean = clean.replace(
    /\[(?:from\s+[^\]]+|original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|feat\.?[^\]]+|ft\.?[^\]]+|remix(?:\s+(?:version|mix))?|live(?:\s+[^\]]*)?|acoustic(?:\s+version)?|cover(?:\s+version)?|instrumental(?:\s+version)?|karaoke(?:\s+version)?|slowed(?:\s*\+\s*reverb)?|sped\s*up|speed\s*up|lo-?fi(?:\s+version)?|radio\s*edit|extended(?:\s*mix)?|remaster(?:ed)?(?:\s*\d{4})?|deluxe(?:\s+edition)?|bonus\s*track|version|reprise|dub|mashup|unplugged|tribute(?:\s+to\s+[^\]]*)?)\]/gi,
    ' '
  )

  // 2. Remove hyphenated suffixes:
  // e.g. - From ..., - Remix, - Live, - Acoustic, - Slowed + Reverb, etc.
  clean = clean.replace(
    /\s*[-–—]\s*(?:from\s+.*|remix.*|live.*|acoustic.*|cover.*|instrumental.*|karaoke.*|slowed.*|sped\s*up.*|speed\s*up.*|lo-?fi.*|radio\s*edit.*|extended.*|remaster(?:ed)?.*|version.*|reprise.*|unplugged.*|tribute.*|dub.*|mashup.*)$/gi,
    ' '
  )

  // 3. Remove standalone feature clauses: "feat. ...", "ft. ..."
  clean = clean.replace(/\b(?:feat|ft)\.?\s+[^-()[\]]+/gi, ' ')

  // 4. Remove punctuation and collapse spaces
  clean = clean.replace(/[^a-z0-9\s]/gi, ' ')
  clean = clean.replace(/\s+/g, ' ').trim()

  return clean || title.toLowerCase().trim()
}

/**
 * Normalizes an artist name to lowercase alphanumeric format.
 */
export function normalizeArtistName(name: string): string {
  if (!name) return 'unknown'
  const decoded = decodeEntities(name).toLowerCase()
  return decoded.replace(/[^a-z0-9]/gi, '').trim() || 'unknown'
}

/**
 * Creates a normalized song identity for any track.
 * Combines normalized core title and primary artist key so that duplicate
 * releases of the same song merge, while genuinely different songs by
 * different artists sharing the same title (e.g. "Perfect" by Ed Sheeran
 * vs. "Perfect" by One Direction) are never falsely conflated.
 */
export function getCanonicalSongKey(track: Song): string {
  if (!track || !track.name) return ''

  const normTitle = normalizeSongTitle(track.name)

  // Use primary artists sorted, so artist order permutations don't break key
  const primaryArtists = (track.artists?.primary || [])
    .map((a) => (typeof a === 'string' ? a : a?.name || ''))
    .filter(Boolean)
    .map((name) => normalizeArtistName(name))
    .filter((n) => n && n !== 'unknown')
    .sort()
    .slice(0, 4)
    .join('-')

  const artistAnchor = primaryArtists || normalizeArtistName(track.album?.name || 'unknown')

  return `${normTitle}::${artistAnchor}`
}

/**
 * Returns the primary lead artist identifier for a track.
 */
export function getLeadArtistAnchor(track: Song): string {
  if (!track) return 'unknown'
  const primary = track.artists?.primary?.[0]?.name
  if (primary) return normalizeArtistName(primary)
  const all = track.artists?.all?.[0]?.name
  if (all) return normalizeArtistName(all)
  const rawSong = track as unknown as Record<string, unknown>
  if (typeof rawSong.singers === 'string' && rawSong.singers.trim()) {
    const firstSinger = rawSong.singers.split(',')[0]?.trim()
    if (firstSinger) return normalizeArtistName(firstSinger)
  }
  return 'unknown'
}

/**
 * Returns a lead-artist canonical key: normalized title + lead artist.
 * Ensures duplicate releases of the exact same song with different compilation or
 * secondary artist tags (e.g. Diwali Party vs movie album) collapse cleanly to one track.
 */
export function getLeadSongKey(track: Song): string {
  if (!track || !track.name) return ''
  const normTitle = normalizeSongTitle(track.name)
  const lead = getLeadArtistAnchor(track)
  return `${normTitle}::${lead}`
}

/**
 * Conservatively analyzes a track's metadata to determine if it represents
 * an alternate version (Remix, Live, Acoustic, Cover, Slowed, etc.) versus
 * an official original studio release.
 */
export function analyzeTrackVersion(track: Song): VersionAnalysis {
  if (!track) {
    return { isAlternate: false, originalityScore: 1.0, reasons: [] }
  }

  const title = decodeEntities(track.name || '')
  const albumName = decodeEntities(track.album?.name || '')
  const primaryArtist = track.artists?.primary?.[0]?.name || ''
  const reasons: string[] = []

  // Pattern tests targeting parentheticals, hyphens, and title boundaries
  const testPattern = (regex: RegExp) => regex.test(title) || regex.test(albumName)

  // 1. Remix / DJ Mix
  if (
    testPattern(/[([–—]\s*(?:remix|club\s*mix|dance\s*mix|vip\s*mix|dj\s*mix|flip)\b/i) ||
    /\b(?:remix|dj\s*mix)\b/i.test(title)
  ) {
    reasons.push('Remix or DJ mix indicator')
    return {
      isAlternate: true,
      versionType: 'remix',
      originalityScore: 0.4,
      reasons,
    }
  }

  // 2. Slowed + Reverb
  if (testPattern(/\b(?:slowed(?:\s*\+\s*reverb)?|reverb)\b/i)) {
    reasons.push('Slowed or reverb version')
    return {
      isAlternate: true,
      versionType: 'slowed',
      originalityScore: 0.3,
      reasons,
    }
  }

  // 3. Sped Up / Speed Up
  if (testPattern(/\b(?:sped\s*up|speed\s*up|nightcore)\b/i)) {
    reasons.push('Sped-up version')
    return {
      isAlternate: true,
      versionType: 'sped_up',
      originalityScore: 0.3,
      reasons,
    }
  }

  // 4. Karaoke / Instrumental
  if (
    testPattern(/[([–—]\s*(?:instrumental|karaoke|backing\s*track|playback)\b/i) ||
    /\b(?:instrumental\s*version|karaoke\s*version)\b/i.test(title)
  ) {
    reasons.push('Instrumental or karaoke track')
    return {
      isAlternate: true,
      versionType: 'instrumental',
      originalityScore: 0.15,
      reasons,
    }
  }

  // 5. Lo-fi
  if (testPattern(/\b(?:lo-?fi(?:\s*(?:version|remix|beats))?)\b/i)) {
    reasons.push('Lo-fi version')
    return {
      isAlternate: true,
      versionType: 'lofi',
      originalityScore: 0.4,
      reasons,
    }
  }

  // 6. Live / Unplugged
  if (
    testPattern(/[([–—]\s*(?:live(?:\s+at|\s+in|\s+from|\s+version)?|unplugged|concert)\b/i) ||
    /\b(?:live\s+at\s+.*|live\s+in\s+.*)\b/i.test(title)
  ) {
    reasons.push('Live recording')
    return {
      isAlternate: true,
      versionType: 'live',
      originalityScore: 0.45,
      reasons,
    }
  }

  // 7. Acoustic
  if (testPattern(/[([–—]\s*(?:acoustic(?:\s*version)?|unplugged)\b/i) || /\bacoustic\s+version\b/i.test(title)) {
    reasons.push('Acoustic version')
    return {
      isAlternate: true,
      versionType: 'acoustic',
      originalityScore: 0.55,
      reasons,
    }
  }

  // 8. Cover / Tribute
  if (
    testPattern(/\b(?:cover(?:\s*version)?|tribute(?:\s+to)?|as\s+made\s+famous\s+by)\b/i) ||
    /tribute|cover\s*band/i.test(primaryArtist)
  ) {
    reasons.push('Cover or tribute recording')
    return {
      isAlternate: true,
      versionType: 'cover',
      originalityScore: 0.25,
      reasons,
    }
  }

  // 9. Mashup / Medley
  if (testPattern(/\b(?:mashup|medley|megamix)\b/i)) {
    reasons.push('Mashup or medley')
    return {
      isAlternate: true,
      versionType: 'mashup',
      originalityScore: 0.35,
      reasons,
    }
  }

  // 10. Radio Edit / Extended
  if (testPattern(/[([–—]\s*(?:radio\s*edit|extended(?:\s*mix)?|club\s*edit)\b/i)) {
    reasons.push('Radio edit or extended version')
    return {
      isAlternate: true,
      versionType: 'edit',
      originalityScore: 0.75,
      reasons,
    }
  }

  // 11. Reprise
  if (testPattern(/[([–—]\s*(?:reprise|part\s*2|pt\.?\s*2)\b/i)) {
    reasons.push('Reprise or alternate part')
    return {
      isAlternate: true,
      versionType: 'reprise',
      originalityScore: 0.65,
      reasons,
    }
  }

  // 12. Remastered
  if (testPattern(/[([–—]\s*(?:remaster(?:ed)?(?:\s*\d{4})?)\b/i)) {
    reasons.push('Remastered release')
    return {
      isAlternate: true,
      versionType: 'remaster',
      originalityScore: 0.85,
      reasons,
    }
  }

  // Pristine original studio version
  return {
    isAlternate: false,
    originalityScore: 1.0,
    reasons: ['Original studio recording'],
  }
}

/**
 * Returns true if the track is detected as an alternate version of a song.
 */
export function isAlternateVersion(track: Song): boolean {
  return analyzeTrackVersion(track).isAlternate
}
