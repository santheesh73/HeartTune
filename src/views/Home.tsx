import { useEffect, useState, useRef } from 'react'
import { motion } from 'framer-motion'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../hooks/useAuth'
import { useLanguage } from '../context/LanguageContext'
import { useIsMobile } from '../hooks/useIsMobile'
import { getEffectiveUserId } from '../utils/userSession'

import { generateHomeFeedConfigs, clearRecommendationsCache, type HomeFeedConfig } from '../services/recommendationService'
import TamilArtistAlbums from '../components/TamilArtistAlbums'
import LazySection from '../components/LazySection'
import LanguageChanger from '../components/LanguageChanger'
import YourPlaylistsSection from '../components/YourPlaylistsSection'
import { HomeDeduplicationProvider } from '../context/HomeDeduplicationContext'

export default function Home() {
  const { user } = useAuth()
  const { language } = useLanguage()
  const isMobile = useIsMobile()
  const queryClient = useQueryClient()
  const isInitialMount = useRef(true)
  
  const [configs, setConfigs] = useState<HomeFeedConfig[]>(() =>
    generateHomeFeedConfigs(user?.id || null, language)
  )

  useEffect(() => {
    const fetchFeeds = () => {
      const feedConfigs = generateHomeFeedConfigs(user?.id || null, language)
      setConfigs(feedConfigs)
    }

    if (isInitialMount.current) {
      isInitialMount.current = false
    } else {
      fetchFeeds()
    }

    let debounceTimer: ReturnType<typeof setTimeout> | null = null

    const handleUpdate = () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer)
      }
      debounceTimer = setTimeout(() => {
        // Clear Redis cache so new data is fetched for the effective user
        const effectiveUserId = user?.id || getEffectiveUserId()
        void clearRecommendationsCache(effectiveUserId)
        // Invalidate tanstack query cache for home sections so they re-fetch
        void queryClient.invalidateQueries({ queryKey: ['home'] })
        fetchFeeds()
      }, 500)
    }

    window.addEventListener('hearttune:recently-played-updated', handleUpdate)
    window.addEventListener('hearttune:recommendations-invalidate', handleUpdate)

    return () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer)
      }
      window.removeEventListener('hearttune:recently-played-updated', handleUpdate)
      window.removeEventListener('hearttune:recommendations-invalidate', handleUpdate)
    }
  }, [language, user?.id, queryClient])

  const hour = new Date().getHours()
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const firstName = user?.name?.split(' ')[0]
  const greetingLine = firstName ? `${greeting}, ${firstName}` : greeting

  return (
    <HomeDeduplicationProvider>
      <div className="page home-page pb-20">
        <motion.header
          className="page-header hero-header flex items-center justify-between gap-4"
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <div className="min-w-0 flex-1">
            <h1>
              {greetingLine}{' '}
              <span role="img" aria-label="waving hand">
                {'\u{1F44B}'}
              </span>
            </h1>
            <p>Discover music that moves your heart</p>
          </div>
          {!isMobile && (
            <div className="shrink-0 hero-desktop-language-selector">
              <LanguageChanger />
            </div>
          )}
        </motion.header>

        <div className="flex flex-col gap-7 sm:gap-8">
          {configs.map((config, i) => (
            <div key={config.id || `section-${i}`} className="flex flex-col gap-7 sm:gap-8">
              <div>
                <LazySection config={config} index={i} eager={i < 6} />
              </div>

              {/* 'Your Playlists' placed right after the Trending Songs playlist */}
              {(config.id === 'trending' || config.id === 'trending_songs') && (
                <YourPlaylistsSection />
              )}
            </div>
          ))}

          {/* Preserve original language-specific album blocks */}
          {language === 'tamil' ? <TamilArtistAlbums /> : null}
        </div>
      </div>
    </HomeDeduplicationProvider>
  )
}
