import { useQuery } from '@tanstack/react-query'
import { getGenericSections, type HomeSection } from '../services/recommendationService'
import { readOfflineCache } from '../utils/offlineCache'

export function useGenericSections(language: string) {
  const cacheKey = `generic_sections_cache:${language}`
  return useQuery<HomeSection[]>({
    queryKey: ['generic-sections', language],
    queryFn: () => getGenericSections(language),
    staleTime: 15 * 60 * 1000, // 15 minutes
    gcTime: 60 * 60 * 1000, // 1 hour
    refetchOnWindowFocus: false,
    initialData: () => readOfflineCache<HomeSection[]>(cacheKey, []),
    initialDataUpdatedAt: 0,
  })
}

