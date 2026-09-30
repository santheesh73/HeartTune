import { useQuery } from '@tanstack/react-query'
import { getGenericSections, type HomeSection } from '../services/recommendationService'

export function useGenericSections(language: string) {
  return useQuery<HomeSection[]>({
    queryKey: ['generic-sections', language],
    queryFn: () => getGenericSections(language),
    staleTime: 15 * 60 * 1000, // 15 minutes
    gcTime: 60 * 60 * 1000, // 1 hour
    refetchOnWindowFocus: false,
  })
}
