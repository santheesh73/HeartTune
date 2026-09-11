import type { Song } from '../../../types'
import { getCanonicalSongKey } from './songIdentity'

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
  existingUsedIds?: Set<string>
  existingUsedCanonicalKeys?: Set<string>
  preserveEmptySections?: boolean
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
  if (candidate.name && candidate.artists?.primary) {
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
 * Deduplicates items within a single collection using their stable IDs.
 * Preserves the original ranking/ordering.
 */
export function deduplicateItems<T extends { id?: unknown }>(items: T[]): T[] {
  if (!Array.isArray(items) || items.length === 0) return []

  const seenIds = new Set<string>()
  const seenCanonicalKeys = new Set<string>()
  const uniqueItems: T[] = []

  for (const item of items) {
    const rawId = normalizeContentId(item?.id)
    if (!rawId) continue
    if (seenIds.has(rawId)) continue

    const canonicalKey = getContentCanonicalKey(item)
    if (canonicalKey && seenCanonicalKeys.has(canonicalKey)) {
      continue
    }

    seenIds.add(rawId)
    if (canonicalKey) {
      seenCanonicalKeys.add(canonicalKey)
    }
    uniqueItems.push(item)
  }

  return uniqueItems
}

/**
 * Global Home-page Cross-Section Deduplication Layer.
 *
 * Processes sections in deterministic priority order:
 * 1. Tracks globally used stable IDs and canonical song keys.
 * 2. Removes duplicates from lower-priority sections when already shown in higher-priority ones.
 * 3. Replenishes depleted sections from their candidate pool up to `targetSize` (default 24).
 * 4. Preserves the original ranking/ordering of candidates.
 */
export function deduplicateCrossSections<S extends HomeSectionCandidate>(
  sections: S[],
  options: CrossSectionDeduplicationOptions = {}
): S[] {
  if (!Array.isArray(sections) || sections.length === 0) return []

  const targetSize = options.targetSize ?? 24
  const globallyUsedIds = new Set<string>(options.existingUsedIds || [])
  const globallyUsedCanonicalKeys = new Set<string>(options.existingUsedCanonicalKeys || [])

  // Process sections in deterministic order
  return sections.map((section) => {
    if (!section) return section

    // Use available candidate pool if present, otherwise fallback to items
    const sourceCandidates = Array.isArray(section.candidates) && section.candidates.length > 0
      ? section.candidates
      : (Array.isArray(section.items) ? section.items : [])

    const sectionSeenIds = new Set<string>()
    const sectionSeenCanonicalKeys = new Set<string>()
    const uniqueItems: Song[] = []

    for (const item of sourceCandidates) {
      if (uniqueItems.length >= targetSize) break

      const id = normalizeContentId(item?.id)
      if (!id) continue

      // Exclude if already shown in this section or in a higher-priority section
      if (sectionSeenIds.has(id) || globallyUsedIds.has(id)) {
        continue
      }

      // Check canonical song key to avoid different IDs of the exact same composition
      const canonicalKey = getContentCanonicalKey(item)
      if (canonicalKey) {
        if (sectionSeenCanonicalKeys.has(canonicalKey) || globallyUsedCanonicalKeys.has(canonicalKey)) {
          continue
        }
      }

      // Mark as seen locally and globally
      sectionSeenIds.add(id)
      globallyUsedIds.add(id)

      if (canonicalKey) {
        sectionSeenCanonicalKeys.add(canonicalKey)
        globallyUsedCanonicalKeys.add(canonicalKey)
      }

      uniqueItems.push(item)
    }

    return {
      ...section,
      items: uniqueItems,
    } as S
  })
}
