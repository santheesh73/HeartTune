import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Heart, Download, Clock, ChevronRight, ListMusic, Plus, DownloadCloud } from 'lucide-react'
import { useLibrary } from '../context/LibraryContext'
import { useAuth } from '../hooks/useAuth'
import { usePlaylists } from '../hooks/usePlaylists'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from '../components/ArtworkImage'
import PlaylistModal from '../components/PlaylistModal'
import { getGenericSections, type HomeSection } from '../services/recommendationService'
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
  const [genericSections, setGenericSections] = useState<HomeSection[]>([])
  
  const [activeFilter, setActiveFilter] = useState<FilterType>('all')
  const [genericSectionsLoading, setGenericSectionsLoading] = useState(true)

  useEffect(() => {
    setGenericSectionsLoading(true)
    void getGenericSections(language)
      .then((sections) => {
        setGenericSections(sections)
      })
      .finally(() => {
        setGenericSectionsLoading(false)
      })
  }, [language])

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
          
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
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
                  }}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
        </div>

        {playlistsLoading || (genericSectionsLoading && genericSections.length === 0) ? (
          <div className="album-grid" style={{ marginTop: '16px' }}>
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="album-card skeleton-row" style={{ height: '220px', borderRadius: 'var(--radius-lg)' }} />
            ))}
          </div>
        ) : (
          <div className="album-grid" style={{ marginTop: '16px' }}>
            {shouldShowUserPlaylists && playlists.map((playlist, index) => (
              <motion.div
                key={playlist.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.03 }}
              >
                <Link to={`/playlist/${playlist.id}`} className="album-card">
                  <div className="album-card-image-wrap" style={{ border: '1px solid var(--border)' }}>
                    {playlist.cover_image ? (
                      <ArtworkImage
                        src={playlist.cover_image}
                        alt={playlist.name}
                        className="album-card-image"
                        sizes="(max-width: 640px) 44vw, (max-width: 1100px) 25vw, 220px"
                      />
                    ) : (
                      <div className="album-card-image" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-elevated)' }}>
                        <ListMusic size={48} style={{ color: 'var(--text-muted)' }} />
                      </div>
                    )}
                  </div>
                  
                  <h3 className="album-card-title">{playlist.name}</h3>
                  <p className="album-card-artist" style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                    <span>{playlist.songCount || 0} songs</span>
                    {playlist.is_public && (
                      <span style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: '4px', fontSize: '9px', textTransform: 'uppercase', letterSpacing: '1px' }}>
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
                          sizes="(max-width: 640px) 44vw, (max-width: 1100px) 25vw, 220px"
                        />
                      ) : (
                        <div className="album-card-image" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-elevated)' }}>
                          <ListMusic size={48} style={{ color: 'var(--text-muted)' }} />
                        </div>
                      )}
                    </div>
                    
                    <h3 className="album-card-title">{cleanPlaylistTitle(section.title)}</h3>
                    <p className="album-card-artist" style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                      <span>{section.items.length || 0} songs</span>
                      <span style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: '4px', fontSize: '9px', textTransform: 'uppercase', letterSpacing: '1px' }}>
                        Curated
                      </span>
                    </p>
                  </Link>
                </motion.div>
              )
            })}

            {shouldShowUserPlaylists && (
              <>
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
                      <Plus size={48} className="text-white/40" />
                    </div>
                    <h3 className="album-card-title mt-3">Create Playlist</h3>
                  </button>
                </motion.div>

                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: (playlists.length + filteredGenericSections.length + 1) * 0.03 }}
                >
                  <Link 
                    to="/import"
                    className="album-card w-full h-full text-left"
                    style={{ background: 'transparent', padding: 0, textDecoration: 'none' }}
                  >
                    <div className="album-card-image-wrap flex items-center justify-center transition-colors" style={{ border: '1px dashed var(--border)', background: 'var(--bg-elevated)' }}>
                      <DownloadCloud size={44} className="text-white/40" />
                    </div>
                    <h3 className="album-card-title mt-3">Import Playlist</h3>
                  </Link>
                </motion.div>
              </>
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
            {likedSongs.slice(0, 5).map((song) => {
              const images = getArtworkCandidates(song.image, '150x150')
              return (
              <div key={song.id} className="recent-item">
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
