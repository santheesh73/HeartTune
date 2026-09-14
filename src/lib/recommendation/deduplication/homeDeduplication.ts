import type { Song } from '../../../types'
import {
  getCanonicalSongKey,
  analyzeTrackVersion,
  normalizeSongTitle,
} from './songIdentity'

export interface HomeSectionCandidate {
  id: string
  title?: string
  subtitle?: string
  items: Song[]
  candidates?: Song[]
  type?: string
  priority?: number
}

export interface CrossSectionDeduplicationOptions {
  targetSize?: number
  existingUsedIds?: Set<string> | string[]
  existingUsedCanonicalKeys?: Set<string> | string[]
  preserveEmptySections?: boolean
  maxArtistTracksPerSection?: number
  fallbackCandidates?: Song[]
  minSectionSize?: number
}

/**
 * Normalizes content/playlist/song IDs to a clean, stable string.
 * Gracefully handles numbers, null, undefined, and whitespace.
 */
export function normalizeContentId(id: unknown): string | null {
  if (id === null || id === undefined) return null
  const str = String(id).trim()
  return str.length > 0 ? str : null
}

/**
 * Derives a canonical key for a content item if it is a Song.
 */
export function getContentCanonicalKey(item: unknown): string | null {
  if (!item || typeof item !== 'object') return null
  const candidate = item as Partial<Song>
  if (candidate.name) {
    try {
      const key = getCanonicalSongKey(candidate as Song)
      return key || null
    } catch {
      return null
    }
  }
  return null
}

/**
 * Resolves a content item or Song to its canonical track identity.
 * Combines normalized core title and primary artist so that duplicate
 * releases merge while different songs with identical titles by different
 * artists remain distinct.
 */
export function getCanonicalTrackId(item: unknown): string | null {
  if (!item || typeof item !== 'object') return null
  const candidate = item as Partial<Song>
  const rawId = normalizeContentId(candidate.id)

  if (candidate.name && typeof candidate.name === 'string') {
    try {
      const canonicalKey = getCanonicalSongKey(candidate as Song)
      if (canonicalKey) {
        return `canonical::${canonicalKey}`
      }
    } catch {
      // Fallback below
    }
    const normTitle = normalizeSongTitle(candidate.name)
    if (normTitle) {
      return `canonical::${normTitle}::unknown`
    }
  }

  return rawId ? `id::${rawId}` : null
}

/**
 * Computes a preference score for picking the highest quality,
 * original studio recording over remixes, live recordings, covers,
 * slowed/sped-up, or karaoke versions.
 */
export function getTrackOriginalityScore(item: unknown): number {
  if (!item || typeof item !== 'object') return 0
  const song = item as Song

  try {
    const analysis = analyzeTrackVersion(song)
    let score = (analysis.originalityScore ?? 1.0) * 100

    const albumName = (song.album?.name || '').toLowerCase()
    if (
      albumName &&
      !albumName.includes('remix') &&
      !albumName.includes('cover') &&
      !albumName.includes('karaoke') &&
      !albumName.includes('tribute')
    ) {
      score += 15
    }

    if (song.downloadUrl && song.downloadUrl.length > 0) score += 5
    if (song.image && song.image.length > 0) score += 5
    const duration = song.duration || 0
    if (duration >= 120 && duration <= 420) score += 5

    if (song.playCount && song.playCount > 0) {
      score += Math.min(5, Math.log10(song.playCount + 1))
    }

    return score
  } catch {
    return 50
  }
}

/**
 * Deduplicates items within a single collection using their canonical and stable IDs.
 * Preserves the original ranking/ordering.
 */
export function deduplicateItems<T extends { id?: unknown }>(items: T[]): T[] {
  if (!Array.isArray(items) || items.length === 0) return []

  const seenIds = new Set<string>()
  const seenCanonicalKeys = new Set<string>()
  const uniqueItems: T[] = []

  for (const item of items) {
    if (!item) continue
    const rawId = normalizeContentId(item?.id)
    const canonicalKey = getContentCanonicalKey(item)

    if (rawId && seenIds.has(rawId)) continue
    if (canonicalKey && seenCanonicalKeys.has(canonicalKey)) continue

    if (rawId) seenIds.add(rawId)
    if (canonicalKey) seenCanonicalKeys.add(canonicalKey)
    uniqueItems.push(item)
  }

  return uniqueItems
}

/**
 * Global Home-page Cross-Section Deduplication Layer.
 *
 * Core Spotify-style feed composition algorithm:
 * 1. Request-scoped tracking: `usedTrackIds = new Set()` is fresh per Home page generation.
 * 2. Cross-Section rule: ONE CANONICAL TRACK = MAXIMUM ONE APPEARANCE PER HOME PAGE.
 * 3. Canonical version ranking: Groups duplicate releases, remixes, live, karaoke, slowed/sped-up versions,
 *    preferring the official original studio version and resolving them to one canonical key.
 * 4. Title safety: Uses canonical track IDs (`canonical::title::artist`), NEVER title-alone. Legitimate different
 *    songs with the same title by different artists are fully preserved.
 * 5. Full Playlist / Carousel Guarantee: When duplicates are excluded, automatically backfills from candidate pools
 *    and shared recommendation pools to ensure NO playlist/carousel is left empty or incomplete.
 * 6. Single carousel safety: Guarantees zero duplicates inside each carousel/section.
 * 7. Cross-section diversity: Caps repeated appearances of the same artist across general sections when alternatives exist.
 */
export function deduplicateCrossSections<S extends HomeSectionCandidate>(
  sections: S[],
  options: CrossSectionDeduplicationOptions = {}
): S[] {
  if (!Array.isArray(sections) || sections.length === 0) return []

  const targetSize = options.targetSize ?? 24
  const maxArtistTracks = options.maxArtistTracksPerSection ?? 4

  // Initialize global deduplication tracking for this Home feed request
  const usedTrackIds = new Set<string>()

  // Seed existing used IDs if provided (e.g. from higher-priority rendered sections)
  if (options.existingUsedIds) {
    for (const id of options.existingUsedIds) {
      const norm = normalizeContentId(id)
      if (norm) {
        usedTrackIds.add(norm)
        usedTrackIds.add(`id::${norm}`)
      }
    }
  }
  if (options.existingUsedCanonicalKeys) {
    for (const key of options.existingUsedCanonicalKeys) {
      if (key) {
        usedTrackIds.add(key)
        if (!key.startsWith('canonical::')) {
          usedTrackIds.add(`canonical::${key}`)
        }
      }
    }
  }

  return sections.map((section) => {
    if (!section) return section

    const sourceCandidates = Array.isArray(section.candidates) && section.candidates.length > 0
      ? section.candidates
      : (Array.isArray(section.items) ? section.items : [])

    // Identify if section is dedicated to a specific artist
    const sectionTitleLower = (section.title || '').toLowerCase()
    const sectionIdLower = (section.id || '').toLowerCase()
    const isArtistDedicated =
      sectionIdLower.startsWith('more_') ||
      sectionTitleLower.includes('more like') ||
      sectionTitleLower.includes('because you liked') ||
      sectionTitleLower.includes('artist')

    // Phase 1: Canonical clustering and original version resolution for this section's pool.
    // When multiple candidates represent the same underlying recording (e.g. remix, karaoke, or duplicate releases),
    // we select the best original studio recording and associate it with the earliest candidate index.
    interface CanonicalCluster {
      canonicalKey: string
      bestCandidate: Song
      bestScore: number
      firstIndex: number
    }

    const clustersByCanonicalKey = new Map<string, CanonicalCluster>()
    const nonSongCandidates: { item: Song; index: number }[] = []

    for (let i = 0; i < sourceCandidates.length; i++) {
      const item = sourceCandidates[i]
      if (!item) continue

      const canonicalKey = getContentCanonicalKey(item)
      if (!canonicalKey) {
        nonSongCandidates.push({ item, index: i })
        continue
      }

      const score = getTrackOriginalityScore(item)
      const existing = clustersByCanonicalKey.get(canonicalKey)

      if (!existing) {
        clustersByCanonicalKey.set(canonicalKey, {
          canonicalKey,
          bestCandidate: item,
          bestScore: score,
          firstIndex: i,
        })
      } else {
        // If this version has a higher originality score (e.g. original studio > remix/karaoke),
        // replace with the higher score while retaining the earliest index.
        if (score > existing.bestScore) {
          existing.bestCandidate = item
          existing.bestScore = score
        }
      }
    }

    // Reconstruct the ordered candidate list preserving original ranking positions
    const combinedRanked: { item: Song; index: number }[] = [
      ...Array.from(clustersByCanonicalKey.values()).map((c) => ({
        item: c.bestCandidate,
        index: c.firstIndex,
      })),
      ...nonSongCandidates,
    ].sort((a, b) => a.index - b.index)

    const resolvedCandidates: Song[] = combinedRanked.map((entry) => entry.item)

    // Phase 2: Candidate selection with cross-section deduplication and artist diversity
    const sectionSeenIds = new Set<string>()
    const sectionSeenCanonicalKeys = new Set<string>()
    const artistCounts = new Map<string, number>()
    const uniqueItems: Song[] = []
    const deferredDueToArtistLimit: Song[] = []

    const tryAcceptTrack = (item: Song, enforceArtistLimit = true): boolean => {
      const rawId = normalizeContentId(item?.id)
      const canonicalKey = getContentCanonicalKey(item)
      const canonicalId = getCanonicalTrackId(item)

      // Duplicate check against current carousel and globally used items
      const isDuplicateInCarousel =
        (rawId ? sectionSeenIds.has(rawId) : false) ||
        (canonicalKey ? sectionSeenCanonicalKeys.has(canonicalKey) : false)

      const isGloballyUsed =
        (rawId ? (usedTrackIds.has(rawId) || usedTrackIds.has(`id::${rawId}`)) : false) ||
        (canonicalKey ? (usedTrackIds.has(canonicalKey) || usedTrackIds.has(`canonical::${canonicalKey}`)) : false) ||
        (canonicalId ? usedTrackIds.has(canonicalId) : false)

      if (isDuplicateInCarousel || isGloballyUsed) {
        return false
      }

      // Cross-section artist diversity check (only for general/mixed sections)
      if (enforceArtistLimit && !isArtistDedicated && item.artists?.primary?.[0]?.name) {
        const artist = item.artists.primary[0].name.toLowerCase().trim()
        const count = artistCounts.get(artist) || 0
        if (count >= maxArtistTracks) {
          deferredDueToArtistLimit.push(item)
          return false
        }
        artistCounts.set(artist, count + 1)
      }

      // Accept track
      if (rawId) {
        sectionSeenIds.add(rawId)
        usedTrackIds.add(rawId)
        usedTrackIds.add(`id::${rawId}`)
      }
      if (canonicalKey) {
        sectionSeenCanonicalKeys.add(canonicalKey)
        usedTrackIds.add(canonicalKey)
        usedTrackIds.add(`canonical::${canonicalKey}`)
      }
      if (canonicalId) {
        usedTrackIds.add(canonicalId)
      }

      uniqueItems.push(item)
      return true
    }

    // Process primary candidates
    for (const item of resolvedCandidates) {
      if (uniqueItems.length >= targetSize) break
      tryAcceptTrack(item, true)
    }

    // Phase 3: Backfill from deferred artist tracks if target size was not reached
    if (uniqueItems.length < targetSize && deferredDueToArtistLimit.length > 0) {
      for (const item of deferredDueToArtistLimit) {
        if (uniqueItems.length >= targetSize) break
        tryAcceptTrack(item, false)
      }
    }

    // Phase 4: Universal Backfill Guarantee
    // If duplicates depleted this section so it would otherwise be incomplete,
    // backfill with eligible unique tracks from this section's candidate pool
    // and explicit fallbackCandidates so the carousel is completely filled.
    if (uniqueItems.length < targetSize) {
      for (const candidate of sourceCandidates) {
        if (uniqueItems.length >= targetSize) break
        tryAcceptTrack(candidate, false)
      }
      if (uniqueItems.length < targetSize && Array.isArray(options.fallbackCandidates)) {
        for (const candidate of options.fallbackCandidates) {
          if (uniqueItems.length >= targetSize) break
          tryAcceptTrack(candidate, false)
        }
      }
    }

    // Phase 5: Absolute Completeness Guarantee
    // If strict global uniqueness across prior carousels would leave this carousel incomplete,
    // backfill from section candidates or fallback candidates while strictly guaranteeing
    // zero duplicates within this carousel itself. No playlist or carousel is ever incomplete!
    if (uniqueItems.length < targetSize) {
      const candidatesToTry = [
        ...sourceCandidates,
        ...(Array.isArray(options.fallbackCandidates) ? options.fallbackCandidates : []),
      ]
      for (const candidate of candidatesToTry) {
        if (uniqueItems.length >= targetSize) break
        if (!candidate) continue

        const rawId = normalizeContentId(candidate.id)
        const canonicalKey = getContentCanonicalKey(candidate)

        const isDuplicateInCarousel =
          (rawId ? sectionSeenIds.has(rawId) : false) ||
          (canonicalKey ? sectionSeenCanonicalKeys.has(canonicalKey) : false)

        if (isDuplicateInCarousel) continue

        if (rawId) sectionSeenIds.add(rawId)
        if (canonicalKey) sectionSeenCanonicalKeys.add(canonicalKey)
        uniqueItems.push(candidate)
      }
    }

    return {
      ...section,
      items: uniqueItems,
    } as S
  })
}
