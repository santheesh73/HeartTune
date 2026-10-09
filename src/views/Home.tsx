import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../hooks/useAuth'
import { useLanguage } from '../context/LanguageContext'
import {
  generateHomeFeedConfigs,
  clearRecommendationsCache,
  getTrendingSongs,
  type HomeFeedConfig,
} from '../services/recommendationService'
import TamilArtistAlbums from '../components/TamilArtistAlbums'
import LazySection from '../components/LazySection'
import YourPlaylistsSection from '../components/YourPlaylistsSection'
import { HomeDeduplicationProvider } from '../context/HomeDeduplicationContext'
import HomeHeader, { type HomeFilterCategory } from '../components/HomeHeader'
import HomeQuickAccess from '../components/HomeQuickAccess'
import HomeHeroSpotlight from '../components/HomeHeroSpotlight'
import FeaturedArtistsSection from '../components/FeaturedArtistsSection'
import HomeVibesGrid from '../components/HomeVibesGrid'

export default function Home() {
  const { user } = useAuth()
  const { language } = useLanguage()
  const [selectedCategory, setSelectedCategory] = useState<HomeFilterCategory>('all')

  const [configs, setConfigs] = useState<HomeFeedConfig[]>(() =>
    generateHomeFeedConfigs(user?.id || null, language)
  )

  useEffect(() => {
    const fetchFeeds = () => {
      const feedConfigs = generateHomeFeedConfigs(user?.id || null, language)
      setConfigs(feedConfigs)
    }

    fetchFeeds()

    const handleUpdate = () => {
      // Clear Redis cache so new data is fetched
      if (user?.id) {
        clearRecommendationsCache(user.id)
      }
      // Small debounce to prevent multiple rapid refreshes
      setTimeout(fetchFeeds, 1000)
    }

    window.addEventListener('hearttune:recently-played-updated', handleUpdate)
    window.addEventListener('hearttune:recommendations-invalidate', handleUpdate)

    return () => {
      window.removeEventListener('hearttune:recently-played-updated', handleUpdate)
      window.removeEventListener('hearttune:recommendations-invalidate', handleUpdate)
    }
  }, [language, user?.id])

  // Fetch top trending release for the Discovery Hero Spotlight
  const { data: trendingSection } = useQuery({
    queryKey: ['home-trending-spotlight', language],
    queryFn: () => getTrendingSongs(language),
    staleTime: 15 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  const spotlightSong = trendingSection?.items?.[0] || null
  const spotlightQueue = trendingSection?.items || []

  // Filter feed configs based on selected category tab
  const filteredConfigs = configs.filter((config) => {
    if (selectedCategory === 'all') return true
    if (selectedCategory === 'music') {
      return (
        config.id === 'continue_listening' ||
        config.id === 'trending' ||
        config.id === 'trending_songs' ||
        config.id === 'based_on_likes_custom' ||
        config.id === 'discover_weekly' ||
        config.id === 'trending_for_you'
      )
    }
    if (selectedCategory === 'playlists') {
      return (
        config.id.startsWith('playlist_') ||
        config.id === 'romantic' ||
        config.id === 'party' ||
        config.id === 'chill' ||
        config.id === 'workout'
      )
    }
    if (selectedCategory === 'artists') {
      return config.id.startsWith('more_')
    }
    if (selectedCategory === 'vibes') {
      return (
        config.id === 'chill' ||
        config.id === 'workout' ||
        config.id === 'party' ||
        config.id === 'romantic' ||
        config.id === 'melody' ||
        config.id === 'mass_kuthu'
      )
    }
    return true
  })

  // In 'all' view, split feed into upper and lower halves to interleave distinct layouts
  const upperConfigs = selectedCategory === 'all' ? filteredConfigs.slice(0, 2) : filteredConfigs
  const lowerConfigs = selectedCategory === 'all' ? filteredConfigs.slice(2) : []

  return (
    <HomeDeduplicationProvider>
      <div className="page home-page pb-20">
        {/* Contextual Header with greeting, search shortcut & category tabs */}
        <HomeHeader
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
        />

        {/* 1. Quick-Access Personalized Shortcuts (always visible in 'all' view) */}
        {selectedCategory === 'all' && <HomeQuickAccess />}

        {/* 2. Featured Discovery Hero Spotlight (visible in 'all' and 'music' views) */}
        {(selectedCategory === 'all' || selectedCategory === 'music') && (
          <HomeHeroSpotlight song={spotlightSong} queue={spotlightQueue} />
        )}

        {/* 3. Upper Content Sections (e.g. Continue Listening, Trending Hits) */}
        <div className="flex flex-col gap-6 sm:gap-7">
          {upperConfigs.map((config, i) => (
            <div key={config.id || `section-${i}`} className="flex flex-col gap-6 sm:gap-7">
              <div>
                <LazySection config={config} index={i} eager={i < 6} />
              </div>

              {/* 'Your Playlists' placed right after the Trending Songs playlist */}
              {(config.id === 'trending' || config.id === 'trending_songs') && (
                <YourPlaylistsSection />
              )}
            </div>
          ))}

          {/* Dedicated Playlists tab view */}
          {selectedCategory === 'playlists' && <YourPlaylistsSection />}

          {/* 4. Distinct Layout: Circular Artist Avatars */}
          {(selectedCategory === 'all' || selectedCategory === 'artists') && (
            <FeaturedArtistsSection />
          )}

          {/* 5. Distinct Layout: Mood & Vibe Discovery Tiles */}
          {(selectedCategory === 'all' || selectedCategory === 'vibes') && (
            <HomeVibesGrid />
          )}

          {/* 6. Lower Content Sections (Discover Weekly, Made for You, Curated Collections) */}
          {lowerConfigs.map((config, i) => {
            const actualIndex = i + upperConfigs.length
            return (
              <div
                key={config.id || `lower-section-${actualIndex}`}
                className="flex flex-col gap-6 sm:gap-7"
              >
                <div>
                  <LazySection config={config} index={actualIndex} eager={actualIndex < 6} />
                </div>
              </div>
            )
          })}

          {/* 7. Language-specific Album Collections */}
          {(selectedCategory === 'all' || selectedCategory === 'artists') && language === 'tamil' ? (
            <TamilArtistAlbums />
          ) : null}
        </div>
      </div>
    </HomeDeduplicationProvider>
  )
}
