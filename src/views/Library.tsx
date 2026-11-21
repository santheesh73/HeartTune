import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Heart, Download, Clock, ChevronRight, ListMusic, Plus, DownloadCloud } from 'lucide-react'
import { useLibrary } from '../context/LibraryContext'
import { useAuth } from '../hooks/useAuth'
import { usePlaylists } from '../hooks/usePlaylists'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from '../components/ArtworkImage'
import PlaylistCover from '../components/PlaylistCover'
import PlaylistModal from '../components/PlaylistModal'
import { useGenericSections } from '../hooks/useGenericSections'
import { useLanguage } from '../context/LanguageContext'

const FILTER_TABS = [
  { id: 'all', label: 'All' },
  { id: 'artists', label: 'Artists' },
  { id: 'genres', label: 'Genres & Moods' },
  { id: 'user', label: 'Created by You' },
] as const

type FilterType = (typeof FILTER_TABS)[number]['id']

export default function Library() {
  const { likedSongs, downloadCount } = useLibrary()
  const { playlists, loading: playlistsLoading } = usePlaylists()
  const { user } = useAuth()
  const { language } = useLanguage()
  const [isModalOpen, setIsModalOpen] = useState(false)
  const { data: genericSections = [], isLoading: genericSectionsLoading } = useGenericSections(language)
  
  const [activeFilter, setActiveFilter] = useState<FilterType>('all')
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine)

  useEffect(() => {
    const onOnline = () => setIsOffline(false)
    const onOffline = () => setIsOffline(true)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  const ARTIST_SECTION_IDS = new Set(['anirudh', 'arr', 'sai', 'hiphop', 'gv_prakash', 'ilaiyaraaja'])
  const GENRE_SECTION_IDS = new Set(['trending', 'mass_kuthu', 'melody', 'love', 'chill', 'workout', 'party'])

  const filteredGenericSections = genericSections.filter((section) => {
    if (activeFilter === 'artists') return ARTIST_SECTION_IDS.has(section.id)
    if (activeFilter === 'genres') return GENRE_SECTION_IDS.has(section.id)
    if (activeFilter === 'user') return false
    return true
  })

  const shouldShowUserPlaylists = activeFilter === 'all' || activeFilter === 'user'

  const cleanPlaylistTitle = (title: string) => {
    return title
      .replace(/([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/g, '')
      .trim()
  }

  const items = [
    {
      to: '/liked',
      icon: Heart,
      title: 'Liked Songs',
      desc: `${likedSongs.length} songs`,
      gradient: 'gradient-red',
    },
    {
      to: '/downloads',
      icon: Download,
      title: 'Downloaded',
      desc: `${downloadCount} songs tracked`,
      gradient: 'gradient-dark',
    },
    {
      to: '/import',
      icon: DownloadCloud,
      title: 'Import Playlist',
      desc: 'From Spotify, YouTube & more',
      gradient: 'gradient-indigo',
    },
  ]

  return (
    <div className="page library-page">
      <motion.header
        className="page-header"
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <h1>Your Library</h1>
        <p>Welcome back, {user?.name}</p>
      </motion.header>

      {/* First-Class Beautiful Offline Sanctuary Experience */}
      {isOffline && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8 p-6 rounded-2xl border border-white/10"
          style={{
            background: 'linear-gradient(135deg, rgba(20, 20, 30, 0.95), rgba(10, 10, 18, 0.98))',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
          }}
        >
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-xs font-bold uppercase tracking-widest text-emerald-400">
                Offline Mode Active
              </span>
            </div>
            <span className="text-xs text-white/50">Your downloaded music is ready</span>
          </div>

          <h2 className="text-xl font-bold text-white mb-1">Your Offline Sanctuary</h2>
          <p className="text-sm text-white/60 mb-5">
            {downloadCount > 0
              ? `${downloadCount} songs, lyrics, and playlists saved locally & fully playable without internet.`
              : 'Listen to downloaded music and synced lyrics on the go.'}
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/5">
              <p className="text-xl font-bold text-white">{downloadCount}</p>
              <p className="text-xs text-white/50 mt-1">Downloaded Songs</p>
            </div>
            <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/5">
              <p className="text-xl font-bold text-white">{likedSongs.length}</p>
              <p className="text-xs text-white/50 mt-1">Liked Songs</p>
            </div>
            <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/5">
              <p className="text-xl font-bold text-white">{playlists.length}</p>
              <p className="text-xs text-white/50 mt-1">Playlists</p>
            </div>
            <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/5">
              <p className="text-xl font-bold text-emerald-400">Available</p>
              <p className="text-xs text-white/50 mt-1">Offline Audio & Lyrics</p>
            </div>
          </div>
        </motion.div>
      )}

      <div className="library-cards">
        {items.map(({ to, icon: Icon, title, desc, gradient }, i) => (
          <motion.div
            key={to}
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: i * 0.1 }}
          >
            <Link to={to} className={`library-card ${gradient}`}>
              <div className="library-card-icon">
                <Icon size={32} />
              </div>
              <div>
                <h2>{title}</h2>
                <p>{desc}</p>
              </div>
              <ChevronRight size={24} className="library-card-arrow" />
            </Link>
          </motion.div>
        ))}
      </div>

      <section className="section mt-8">
        <div className="section-header" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '12px' }}>
          <h2><ListMusic size={22} /> Your Playlists</h2>
          
          <div className="hide-scrollbar" style={{ display: 'flex', gap: '8px', flexWrap: 'nowrap', overflowX: 'auto', width: '100%', WebkitOverflowScrolling: 'touch', paddingBottom: '4px' }}>
            {FILTER_TABS.map((tab) => {
              const isActive = activeFilter === tab.id
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveFilter(tab.id)}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '20px',
                    fontSize: '13px',
                    fontWeight: 500,
                    border: isActive ? '1px solid var(--primary, #3b82f6)' : '1px solid var(--border)',
                    background: isActive ? 'var(--primary, #3b82f6)' : 'rgba(255, 255, 255, 0.05)',
                    color: isActive ? '#fff' : 'var(--text-secondary, rgba(255,255,255,0.7))',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    flexShrink: 0,
                    whiteSpace: 'nowrap',
                  }}
                  className="hover:brightness-110 active:scale-95 shrink-0 whitespace-nowrap"
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
        </div>

        {playlistsLoading || (genericSectionsLoading && genericSections.length === 0) ? (
          <div className="album-grid playlist-grid" style={{ marginTop: '16px' }}>
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="album-card skeleton-row" style={{ aspectRatio: '1 / 1.35', minHeight: '135px', borderRadius: 'var(--radius-lg)' }} />
            ))}
          </div>
        ) : (
          <div className="album-grid playlist-grid" style={{ marginTop: '16px' }}>
            {shouldShowUserPlaylists && playlists.map((playlist, index) => (
              <motion.div
                key={playlist.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.03 }}
              >
                <Link to={`/playlist/${playlist.id}`} className="album-card">
                  <div className="album-card-image-wrap" style={{ border: '1px solid var(--border)' }}>
                    <PlaylistCover
                      name={playlist.name}
                      coverImage={playlist.cover_image}
                      coverImages={playlist.cover_images}
                      className="album-card-image"
                      sizes="(max-width: 640px) 30vw, (max-width: 1100px) 25vw, 220px"
                      fallbackIconSize={32}
                    />
                  </div>
                  
                  <h3 className="album-card-title">{playlist.name}</h3>
                  <p className="album-card-artist" style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', marginTop: '3px' }}>
                    <span>{playlist.songCount || 0} songs</span>
                    {playlist.is_public && (
                      <span style={{ background: 'rgba(255,255,255,0.1)', padding: '1px 5px', borderRadius: '4px', fontSize: '8px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                        Public
                      </span>
                    )}
                  </p>
                </Link>
              </motion.div>
            ))}

            {filteredGenericSections.map((section, index) => {
              const coverCandidates = [
                ...(section.items[0]?.image ? getArtworkCandidates(section.items[0].image, '500x500') : []),
                ...section.items.slice(1, 6).flatMap((s) => (s.image ? getArtworkCandidates(s.image, '500x500') : [])),
              ]
              const coverUrl = coverCandidates[0] || ''

              return (
                <motion.div
                  key={section.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: ((shouldShowUserPlaylists ? playlists.length : 0) + index) * 0.03 }}
                >
                  <Link to={`/playlist/curated-${section.id}`} className="album-card">
                    <div className="album-card-image-wrap" style={{ border: '1px solid var(--border)' }}>
                      {coverUrl ? (
                        <ArtworkImage
                          src={coverUrl}
                          fallbackSrcs={coverCandidates.slice(1)}
                          alt={section.title}
                          className="album-card-image"
                          sizes="(max-width: 640px) 30vw, (max-width: 1100px) 25vw, 220px"
                        />
                      ) : (
                        <div className="album-card-image" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-elevated)' }}>
                          <ListMusic size={32} style={{ color: 'var(--text-muted)' }} />
                        </div>
                      )}
                    </div>
                    
                    <h3 className="album-card-title">{cleanPlaylistTitle(section.title)}</h3>
                    <p className="album-card-artist" style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', marginTop: '3px' }}>
                      <span>{section.items.length || 0} songs</span>
                      <span style={{ background: 'rgba(255,255,255,0.1)', padding: '1px 5px', borderRadius: '4px', fontSize: '8px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                        Curated
                      </span>
                    </p>
                  </Link>
                </motion.div>
              )
            })}

            {shouldShowUserPlaylists && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: (playlists.length + filteredGenericSections.length) * 0.03 }}
              >
                <button 
                  onClick={() => setIsModalOpen(true)}
                  className="album-card w-full h-full text-left"
                  style={{ background: 'transparent', padding: 0 }}
                >
                  <div className="album-card-image-wrap flex items-center justify-center transition-colors" style={{ border: '1px dashed var(--border)', background: 'var(--bg-elevated)' }}>
                    <Plus size={32} className="text-white/40" />
                  </div>
                  <h3 className="album-card-title mt-1.5">Create Playlist</h3>
                </button>
              </motion.div>
            )}
          </div>
        )}
      </section>

      {likedSongs.length > 0 && (
        <section className="section">
          <div className="section-header">
            <h2><Clock size={22} /> Recently Liked</h2>
            <Link to="/liked" className="see-all">See all</Link>
          </div>
          <div className="recent-liked">
            {likedSongs.slice(0, 5).map((song, i) => {
              const images = getArtworkCandidates(song.image, '150x150')
              return (
              <div key={`${song.id}-${i}`} className="recent-item">
                <ArtworkImage
                  src={images[0]}
                  fallbackSrcs={images.slice(1)}
                  alt={`${song.name} album artwork`}
                  sizes="48px"
                />
                <span>{song.name}</span>
              </div>
              )
            })}
          </div>
        </section>
      )}

      <PlaylistModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </div>
  )
}
