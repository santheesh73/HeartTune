import { useQuery } from '@tanstack/react-query'
import type { HomeFeedConfig, HomeSection } from '../services/recommendationService'
import { getAppCacheSync, setAppCache, getAppCache } from '../utils/appCache'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'
import { preloadArtwork } from '../lib/utils/artwork'
import { useEffect, useState } from 'react'

export function useHomeSection(config: HomeFeedConfig, enabled = true) {
  const unifiedKey = `offline_fallback:${config.queryKey.join(':')}`
  const [asyncCachedData, setAsyncCachedData] = useState<HomeSection | null>(() => getAppCacheSync<HomeSection>(unifiedKey))

  // Hydrate from IndexedDB in the background if synchronous memory map didn't have it yet
  useEffect(() => {
    if (!asyncCachedData) {
      void getAppCache<HomeSection>(unifiedKey).then((cached) => {
        if (cached) {
          setAsyncCachedData(cached)
          if (cached.items) {
            for (const s of cached.items.slice(0, 4)) {
              preloadArtwork(s.image, '150x150')
            }
          }
        }
      })
    } else if (asyncCachedData.items) {
      for (const s of asyncCachedData.items.slice(0, 4)) {
        preloadArtwork(s.image, '150x150')
      }
    }
  }, [unifiedKey, asyncCachedData])

  return useQuery({
    queryKey: config.queryKey,
    queryFn: async () => {
      const data = await config.fetchFn()
      if (data) {
        void setAppCache(unifiedKey, data)
        writeOfflineCache(unifiedKey, data)
      }
      return data
    },
    staleTime: config.id === 'continue_listening' ? 0 : 2 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    enabled,
    initialData: () => {
      const syncVal = getAppCacheSync<HomeSection>(unifiedKey)
      if (syncVal) return syncVal
      const legacyVal = readOfflineCache<HomeSection | null>(unifiedKey, null)
      if (legacyVal) return legacyVal
      return asyncCachedData || undefined
    },
    initialDataUpdatedAt: 0,
  })
}
