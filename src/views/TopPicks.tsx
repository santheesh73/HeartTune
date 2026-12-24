import { motion } from 'framer-motion'
import { Sparkles, TrendingUp, Play } from 'lucide-react'
import {
  searchSongs,
  searchAlbums,
  getHomeQuery,
  filterFullSongs,
  preferLanguageSongs,
} from '../api/saavn'
import type { Song, Album } from '../types'
import SongCard from '../components/SongCard'
import AlbumCard from '../components/AlbumCard'
import TamilArtistAlbums from '../components/TamilArtistAlbums'
import { usePlayer } from '../context/PlayerContext'
import { useLanguage } from '../context/LanguageContext'
import { useNetwork } from '../context/NetworkContext'
import { useRecentlyPlayed } from '../hooks/useRecentlyPlayed'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../hooks/useAuth'

export default function TopPicks() {
  const { user } = useAuth()
  const { playSong } = usePlayer()
  const { language } = useLanguage()
  const { isOnline } = useNetwork()
  const { recentlyPlayed, loading: recentLoading } = useRecentlyPlayed(8)

  const { data: topPicksData, isFetching } = useQuery({
    queryKey: ['top-picks-data', language],
    queryFn: async () => {
      const [songsData, albumsData] = await Promise.all([
        searchSongs(getHomeQuery(language), 1, 30),
        searchAlbums(language === 'all' ? 'bollywood' : language, 1, 8),
      ])
      const fullSongs = filterFullSongs(songsData.results)
      const filtered = preferLanguageSongs(fullSongs, language)
      const uniqueFiltered = Array.from(new Map(filtered.map((s) => [s.id, s])).values()).slice(0, 24)
      const result = {
        trending: uniqueFiltered,
        albums: albumsData.results || [],
      }
      writeOfflineCache(`hearttune-home:${language}`, result)
      return result
    },
    initialData: () =>
      readOfflineCache<{ trending: Song[]; albums: Album[] }>(
        `hearttune-home:${language}`,
        { trending: [], albums: [] }
      ),
    // Saved picks are only something to show meanwhile. Without this they count as fresh.
    initialDataUpdatedAt: 0,
    staleTime: 10 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  const trending = topPicksData?.trending || []
  const albums = topPicksData?.albums || []
  const nothingToShow = trending.length === 0 && albums.length === 0
  const loading = isFetching && nothingToShow

  return (
    <div className="page top-picks-page">
      <motion.header
        className="page-header mobile-feed-header"
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <div>
          <p className="mobile-feed-kicker">Selected Language</p>
          <h1>{language === 'all' ? 'Top Picks' : `${language[0].toUpperCase()}${language.slice(1)} Picks`}</h1>
        </div>
      </motion.header>

      {loading ? (
        <div className="loading-grid">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="skeleton-card" />
          ))}
        </div>
      ) : (
        <>
          {user ? (
            <section className="section">
              <div className="section-header">
                <h2>
                  <Play size={22} /> Recently Played
                </h2>
              </div>
              {recentLoading ? (
                <div className="loading-grid">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="skeleton-card" />
                  ))}
                </div>
              ) : recentlyPlayed.length === 0 ? (
                <p className="lyricist-subtitle">Songs you play will appear here.</p>
              ) : (
                <div className="flex overflow-x-auto gap-4 sm:gap-6 pb-4 snap-x snap-mandatory hide-scrollbar" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
                  {recentlyPlayed.map((entry, i) => (
                    <div key={`${entry.id}-${i}`} className="snap-start shrink-0 w-[130px] sm:w-[160px] md:w-[180px]">
                      <SongCard
                        song={entry.song}
                        queue={recentlyPlayed.map((item) => item.song)}
                        index={i}
                        eager={i < 4}
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          <section className="section">
            <div className="section-header">
              <h2>
                <TrendingUp size={22} /> Top Picks
              </h2>
              {trending.length > 0 && (
                <button className="play-all-btn" onClick={() => playSong(trending[0], trending)}>
                  <Play size={16} fill="currentColor" /> Play All
                </button>
              )}
            </div>
            {trending.length > 0 && (
              <div className="flex overflow-x-auto gap-4 sm:gap-6 pb-4 snap-x snap-mandatory hide-scrollbar" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
                {trending.map((song, i) => (
                  <div key={`${song.id}-${i}`} className="snap-start shrink-0 w-[130px] sm:w-[160px] md:w-[180px]">
                    <SongCard
                      song={song}
                      queue={trending}
                      index={i}
                      eager={i < 4 && (!user || recentlyPlayed.length === 0)}
                    />
                  </div>
                ))}
              </div>
            )}
            {nothingToShow && (
              <p className="lyricist-subtitle">
                {isOnline
                  ? "Top picks couldn't be loaded. Please try again in a moment."
                  : 'Connect once online to refresh your top picks.'}
              </p>
            )}
          </section>

          {language === 'tamil' ? <TamilArtistAlbums /> : null}

          <section className="section">
            <div className="section-header">
              <h2>
                <Sparkles size={22} /> Popular Albums
              </h2>
            </div>
            {albums.length > 0 && (
              <div className="flex overflow-x-auto gap-4 sm:gap-6 pb-4 snap-x snap-mandatory hide-scrollbar" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
                {albums.map((album, i) => (
                  <div key={`${album.id}-${i}`} className="snap-start shrink-0 w-[130px] sm:w-[160px] md:w-[180px]">
                    <AlbumCard album={album} index={i} />
                  </div>
                ))}
              </div>
            )}
            {nothingToShow && !isOnline && (
              <p className="lyricist-subtitle">Popular albums will appear here after the next online refresh.</p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
