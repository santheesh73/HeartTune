import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronLeft, ChevronRight, ListMusic, Plus } from 'lucide-react'
import { useGenericSections } from '../hooks/useGenericSections'
import { usePlaylists } from '../hooks/usePlaylists'
import { useLanguage } from '../context/LanguageContext'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from './ArtworkImage'
import PlaylistCover from './PlaylistCover'
import PlaylistModal from './PlaylistModal'

const FILTER_TABS = [
  { id: 'all', label: 'All' },
  { id: 'artists', label: 'Artists' },
  { id: 'genres', label: 'Genres & Moods' },
  { id: 'user', label: 'Created by You' },
] as const

type FilterType = (typeof FILTER_TABS)[number]['id']

const ARTIST_SECTION_IDS = new Set(['anirudh', 'arr', 'sai', 'hiphop', 'gv_prakash', 'ilaiyaraaja'])
const GENRE_SECTION_IDS = new Set(['trending', 'mass_kuthu', 'melody', 'love', 'chill', 'workout', 'party'])

function cleanPlaylistTitle(rawTitle: string): string {
  return rawTitle
    .replace(/([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/g, '')
    .trim()
}

export default function YourPlaylistsSection() {
  const { language } = useLanguage()
  const { playlists } = usePlaylists()
  const { data: genericSections = [], isLoading: loading } = useGenericSections(language)
  const [activeFilter, setActiveFilter] = useState<FilterType>('all')
  const [isModalOpen, setIsModalOpen] = useState(false)
  const sliderRef = useRef<HTMLDivElement>(null)

  const scroll = (dir: 'left' | 'right') => {
    if (sliderRef.current) {
      const { scrollLeft, clientWidth } = sliderRef.current
      const scrollAmount = clientWidth * 0.8
      sliderRef.current.scrollTo({
        left: dir === 'left' ? scrollLeft - scrollAmount : scrollLeft + scrollAmount,
        behavior: 'smooth',
      })
    }
  }

  const filteredGenericSections = genericSections.filter((section) => {
    if (activeFilter === 'artists') return ARTIST_SECTION_IDS.has(section.id)
    if (activeFilter === 'genres') return GENRE_SECTION_IDS.has(section.id)
    if (activeFilter === 'user') return false
    return true
  })

  const shouldShowUserPlaylists = activeFilter === 'all' || activeFilter === 'user'

  if (!loading && playlists.length === 0 && genericSections.length === 0) {
    return null
  }

  return (
    <section className="mt-8 mb-6 relative group">
      <div className="section-header px-4 sm:px-6 mb-4 flex flex-col items-start gap-3">
        <div className="flex items-center justify-between w-full">
          <h2 className="flex items-center gap-2.5 text-xl sm:text-2xl font-bold tracking-tight text-white">
            <ListMusic size={24} className="text-white" />
            <span>Your Playlists</span>
          </h2>
          <Link
            to="/library"
            className="text-xs sm:text-sm font-medium text-white/60 hover:text-white transition-colors shrink-0 flex items-center gap-1"
          >
            <span>See all</span>
            <ChevronRight size={16} />
          </Link>
        </div>

        {/* Filter Pills row in a single line on mobile with smooth horizontal scroll */}
        <div className="flex gap-2 flex-nowrap items-center overflow-x-auto w-full hide-scrollbar py-1">
          {FILTER_TABS.map((tab) => {
            const isActive = activeFilter === tab.id
            return (
              <button
                key={tab.id}
                onClick={() => setActiveFilter(tab.id)}
                type="button"
                style={{
                  padding: '6px 16px',
                  borderRadius: '20px',
                  fontSize: '13px',
                  fontWeight: 500,
                  border: isActive ? '1px solid var(--primary, #2563eb)' : '1px solid rgba(255, 255, 255, 0.08)',
                  background: isActive ? 'var(--primary, #2563eb)' : 'rgba(255, 255, 255, 0.05)',
                  color: isActive ? '#fff' : 'rgba(255, 255, 255, 0.7)',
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

      <div className="relative">
        <button
          className="hidden sm:flex absolute left-2 top-[calc(50%-16px)] -translate-y-1/2 z-10 w-9 h-9 items-center justify-center rounded-full bg-black/70 backdrop-blur-md text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/90 hover:scale-105 shadow-xl border border-white/10"
          onClick={() => scroll('left')}
          aria-label="Scroll left"
        >
          <ChevronLeft size={20} />
        </button>

        <div
          ref={sliderRef}
          className="flex overflow-x-auto gap-3.5 sm:gap-4 px-4 sm:px-6 pb-2 pt-1 snap-x snap-mandatory hide-scrollbar"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {loading && genericSections.length === 0 ? (
            Array.from({ length: 7 }).map((_, i) => (
              <div
                key={i}
                className="snap-start shrink-0 w-[130px] sm:w-[165px] md:w-[195px]"
              >
                <div className="album-card skeleton-row" style={{ aspectRatio: '1 / 1.35', minHeight: '140px', borderRadius: 'var(--radius-lg)' }} />
              </div>
            ))
          ) : (
            <AnimatePresence mode="popLayout">
              {/* User Playlists (when All or Created by You is selected) */}
              {shouldShowUserPlaylists &&
                playlists.map((pl, idx) => (
                  <motion.div
                    key={`${pl.id}-${idx}`}
                    className="snap-start shrink-0 w-[130px] sm:w-[165px] md:w-[195px]"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    transition={{ delay: idx * 0.02 }}
                  >
                    <Link to={`/playlist/${pl.id}`} className="album-card group block focus:outline-none h-full">
                      <div className="album-card-image-wrap" style={{ border: '1px solid var(--border)' }}>
                        <PlaylistCover
                          name={pl.name}
                          coverImage={pl.cover_image}
                          coverImages={pl.cover_images}
                          className="album-card-image"
                          sizes="(max-width: 640px) 130px, 195px"
                          fallbackIconSize={32}
                        />
                      </div>
                      <h3 className="album-card-title">{pl.name}</h3>
                      <p className="album-card-artist flex items-center gap-1.5 flex-wrap mt-1">
                        <span>{pl.songCount || 0} songs</span>
                        <span style={{ background: 'rgba(255,255,255,0.1)', padding: '1px 5px', borderRadius: '4px', fontSize: '8px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                          {pl.is_public ? 'Public' : 'By You'}
                        </span>
                      </p>
                    </Link>
                  </motion.div>
                ))}

              {/* Curated Playlists */}
              {filteredGenericSections.map((section, idx) => {
                const coverCandidates = [
                  ...(section.items[0]?.image ? getArtworkCandidates(section.items[0].image, '500x500') : []),
                  ...section.items.slice(1, 6).flatMap((s) => (s.image ? getArtworkCandidates(s.image, '500x500') : [])),
                ]
                const coverUrl = coverCandidates[0] || ''

                return (
                  <motion.div
                    key={`${section.id}-${idx}`}
                    className="snap-start shrink-0 w-[130px] sm:w-[165px] md:w-[195px]"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    transition={{ delay: ((shouldShowUserPlaylists ? playlists.length : 0) + idx) * 0.02 }}
                  >
                    <Link to={`/playlist/curated-${section.id}`} className="album-card group block focus:outline-none h-full">
                      <div className="album-card-image-wrap" style={{ border: '1px solid var(--border)' }}>
                        {coverUrl ? (
                          <ArtworkImage
                            src={coverUrl}
                            fallbackSrcs={coverCandidates.slice(1)}
                            alt={section.title}
                            className="album-card-image"
                            sizes="(max-width: 640px) 130px, 195px"
                            loading={idx < 4 ? 'eager' : 'lazy'}
                          />
                        ) : (
                          <div className="album-card-image flex items-center justify-center bg-white/5">
                            <ListMusic size={32} style={{ color: 'var(--text-muted)' }} />
                          </div>
                        )}
                      </div>
                      <h3 className="album-card-title">{cleanPlaylistTitle(section.title)}</h3>
                      <p className="album-card-artist flex items-center gap-1.5 flex-wrap mt-1">
                        <span>{section.items.length || 0} songs</span>
                        <span style={{ background: 'rgba(255,255,255,0.1)', padding: '1px 5px', borderRadius: '4px', fontSize: '8px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                          Curated
                        </span>
                      </p>
                    </Link>
                  </motion.div>
                )
              })}

              {/* Create Playlist Card */}
              {shouldShowUserPlaylists && (
                <motion.div
                  className="snap-start shrink-0 w-[130px] sm:w-[165px] md:w-[195px]"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                >
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(true)}
                    className="album-card group block w-full text-left focus:outline-none h-full"
                  >
                    <div className="album-card-image-wrap border border-dashed border-white/20 bg-white/5 flex items-center justify-center group-hover:border-blue-500/50 group-hover:bg-blue-500/10 transition-all">
                      <Plus size={32} className="text-white/40 group-hover:text-blue-400 group-hover:scale-110 transition-all" />
                    </div>
                    <h3 className="album-card-title mt-1.5">Create Playlist</h3>
                    <p className="album-card-artist flex items-center gap-1.5 mt-1">
                      <span>New playlist</span>
                    </p>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>

        <button
          className="hidden sm:flex absolute right-2 top-[calc(50%-16px)] -translate-y-1/2 z-10 w-9 h-9 items-center justify-center rounded-full bg-black/70 backdrop-blur-md text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/90 hover:scale-105 shadow-xl border border-white/10"
          onClick={() => scroll('right')}
          aria-label="Scroll right"
        >
          <ChevronRight size={20} />
        </button>
      </div>

      <PlaylistModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </section>
  )
}
