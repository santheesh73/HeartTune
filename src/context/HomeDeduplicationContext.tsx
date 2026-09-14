import React, { createContext, useContext, useState, useCallback, useMemo, useEffect } from 'react'
import type { Song } from '../types'
import type { HomeSection } from '../services/recommendationService'
import {
  deduplicateCrossSections,
  deduplicateItems,
  normalizeContentId,
  getContentCanonicalKey,
} from '../lib/recommendation/deduplication/homeDeduplication'

interface HomeDeduplicationContextType {
  registerSection: (index: number, section: HomeSection | null) => void
  getDeduplicatedSection: (index: number, fallback: HomeSection | null) => HomeSection | null
}

const HomeDeduplicationContext = createContext<HomeDeduplicationContextType | null>(null)

export function HomeDeduplicationProvider({ children }: { children: React.ReactNode }) {
  const [sectionsMap, setSectionsMap] = useState<Map<number, HomeSection>>(new Map())

  const registerSection = useCallback((index: number, section: HomeSection | null) => {
    setSectionsMap((prev) => {
      if (!section) {
        if (!prev.has(index)) return prev
        const next = new Map(prev)
        next.delete(index)
        return next
      }

      const existing = prev.get(index)
      if (existing === section) {
        return prev
      }

      if (
        existing &&
        existing.id === section.id &&
        existing.items.length === section.items.length &&
        existing.items.every((item, i) => item.id === section.items[i]?.id)
      ) {
        return prev
      }

      const next = new Map(prev)
      next.set(index, section)
      return next
    })
  }, [])

  // Memoize the globally deduplicated sections map
  const deduplicatedSectionsMap = useMemo(() => {
    if (sectionsMap.size === 0) return new Map<number, HomeSection>()

    // Sort registered indexes by priority (ascending index: 0, 1, 2, ...)
    const sortedIndexes = Array.from(sectionsMap.keys()).sort((a, b) => a - b)
    const sectionsInOrder = sortedIndexes.map((idx) => sectionsMap.get(idx)!)

    // Collect all candidate pools across sections to pass as fallback pool
    const fallbackCandidates: Song[] = []
    for (const sec of sectionsInOrder) {
      if (Array.isArray(sec.candidates)) fallbackCandidates.push(...sec.candidates)
      else if (Array.isArray(sec.items)) fallbackCandidates.push(...sec.items)
    }

    // Run global cross-section deduplication with guaranteed target size and fallback pool
    const deduplicated = deduplicateCrossSections<HomeSection>(sectionsInOrder, {
      targetSize: 24,
      fallbackCandidates,
    })

    const resultMap = new Map<number, HomeSection>()
    sortedIndexes.forEach((idx, i) => {
      if (deduplicated[i]) {
        resultMap.set(idx, deduplicated[i])
      }
    })

    return resultMap
  }, [sectionsMap])

  const getDeduplicatedSection = useCallback(
    (index: number, fallback: HomeSection | null): HomeSection | null => {
      if (deduplicatedSectionsMap.has(index)) {
        return deduplicatedSectionsMap.get(index)!
      }
      if (!fallback) return null

      // If not yet in deduplicatedSectionsMap, deduplicate immediately against all known higher-priority sections
      const usedIds = new Set<string>()
      const usedCanonicalKeys = new Set<string>()
      const fallbackCandidates: Song[] = []

      for (const [idx, sec] of sectionsMap.entries()) {
        if (sec) {
          if (idx < index) {
            const items = deduplicatedSectionsMap.get(idx)?.items || sec.items
            for (const item of items) {
              const id = normalizeContentId(item?.id)
              if (id) usedIds.add(id)
              const canonicalKey = getContentCanonicalKey(item)
              if (canonicalKey) usedCanonicalKeys.add(canonicalKey)
            }
          }
          if (Array.isArray(sec.candidates)) {
            fallbackCandidates.push(...sec.candidates)
          } else if (Array.isArray(sec.items)) {
            fallbackCandidates.push(...sec.items)
          }
        }
      }

      const deduplicated = deduplicateCrossSections<HomeSection>([fallback], {
        existingUsedIds: usedIds,
        existingUsedCanonicalKeys: usedCanonicalKeys,
        fallbackCandidates,
      })
      return deduplicated[0] || fallback
    },
    [deduplicatedSectionsMap, sectionsMap]
  )

  const value = useMemo(
    () => ({
      registerSection,
      getDeduplicatedSection,
    }),
    [registerSection, getDeduplicatedSection]
  )

  return (
    <HomeDeduplicationContext.Provider value={value}>
      {children}
    </HomeDeduplicationContext.Provider>
  )
}

/**
 * Hook for consuming the global deduplication layer inside a section.
 * Automatically registers the section with the provider and returns the
 * deduplicated version of the section.
 */
export function useDeduplicatedSection(index = 0, rawSection: HomeSection | null): HomeSection | null {
  const context = useContext(HomeDeduplicationContext)
  const registerSection = context?.registerSection

  const sectionId = rawSection?.id ?? ''
  const sectionItemIds = useMemo(() => {
    return rawSection?.items ? rawSection.items.map((i) => i.id).join(',') : ''
  }, [rawSection])

  useEffect(() => {
    if (!registerSection) return
    registerSection(index, rawSection)
    return () => {
      registerSection(index, null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerSection, index, sectionId, sectionItemIds])

  if (!context) {
    // If not within HomeDeduplicationProvider, safely return single-section deduplicated items
    if (!rawSection) return null
    return {
      ...rawSection,
      items: deduplicateItems(rawSection.items),
    }
  }

  return context.getDeduplicatedSection(index, rawSection)
}
