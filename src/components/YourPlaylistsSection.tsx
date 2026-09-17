import React, { useRef, useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ChevronLeft, ChevronRight, ListMusic, Plus } from 'lucide-react'
import { getGenericSections, type HomeSection } from '../services/recommendationService'
import { usePlaylists } from '../hooks/usePlaylists'
import { useLanguage } from '../context/LanguageContext'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from './ArtworkImage'
import PlaylistModal from './PlaylistModal'

function cleanPlaylistTitle(rawTitle: string): string {
  return rawTitle
    .replace(/([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/g, '')
    .trim()
}

export default function YourPlaylistsSection() {
  const { language } = useLanguage()
  const { playlists } = usePlaylists()
  const [genericSections, setGenericSections] = useState<HomeSection[]>([])
  const [loading, setLoading] = useState(true)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const sliderRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    setLoading(true)

    void getGenericSections(language)
      .then((sections) => {
        if (active) {
          setGenericSections(sections)
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })

    return () => {
      active = false
    }
  }, [language])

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

  if (!loading && playlists.length === 0 && genericSections.length === 0) {
    return null
  }

  return (
    <section className="mt-8 mb-4 relative group">
      <div className="flex items-center justify-between gap-4 mb-4 px-4 sm:px-6">
        <div className="flex-1 min-w-0">
          <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-white/90 drop-shadow-sm flex items-center gap-2">
            <ListMusic size={22} className="text-rose-500" />
            <span>Your Playlists</span>
          </h2>
          <p className="text-xs sm:text-sm text-white/50 mt-1">
            Explore curated mixes, artist essentials, and personal collections
          </p>
        </div>

        <Link
          to="/library"
          className="text-xs sm:text-sm font-medium text-white/60 hover:text-white transition-colors shrink-0 flex items-center gap-1"
        >
          <span>See all</span>
          <ChevronRight size={16} />
        </Link>
      </div>

      <div className="relative">
        <button
          className="hidden sm:flex absolute left-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 items-center justify-center rounded-full bg-black/40 backdrop-blur-md text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/60 shadow-lg"
          onClick={() => scroll('left')}
          aria-label="Scroll left"
        >
          <ChevronLeft size={24} />
        </button>

        <div
          ref={sliderRef}
          className="flex overflow-x-auto gap-4 sm:gap-6 px-4 sm:px-6 pb-6 pt-2 snap-x snap-mandatory hide-scrollbar"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {loading && genericSections.length === 0 ? (
            Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="snap-start shrink-0 w-[130px] sm:w-[155px] md:w-[175px]"
              >
                <div
                  className="skeleton-row w-full aspect-square rounded-xl"
                  style={{ height: '160px' }}
                />
              </div>
            ))
          ) : (
            <>
              {/* User Playlists */}
              {playlists.map((pl, idx) => (
                <motion.div
                  key={pl.id}
                  className="snap-start shrink-0 w-[130px] sm:w-[155px] md:w-[175px]"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.03 }}
                >
                  <Link to={`/playlist/${pl.id}`} className="album-card block">
                    <div
                      className="album-card-image-wrap"
                      style={{ border: '1px solid var(--border)' }}
                    >
                      {pl.cover_image ? (
                        <ArtworkImage
                          src={pl.cover_image}
                          alt={pl.name}
                          className="album-card-image"
                          sizes="(max-width: 640px) 130px, 175px"
                        />
                      ) : (
                        <div
                          className="album-card-image flex items-center justify-center"
                          style={{ background: 'var(--bg-elevated)' }}
                        >
                          <ListMusic size={40} style={{ color: 'var(--text-muted)' }} />
                        </div>
                      )}
                    </div>
                    <h3 className="album-card-title mt-2 truncate">{pl.name}</h3>
                    <p
                      className="album-card-artist flex items-center gap-2 mt-1 text-xs"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <span>{pl.songCount || 0} songs</span>
                      {pl.is_public && (
                        <span
                          style={{
                            background: 'rgba(255,255,255,0.1)',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            fontSize: '9px',
                            textTransform: 'uppercase',
                            letterSpacing: '1px',
                          }}
                        >
                          Public
                        </span>
                      )}
                    </p>
                  </Link>
                </motion.div>
              ))}

              {/* Curated Playlists */}
              {genericSections.map((section, idx) => {
                const coverCandidates = [
                  ...(section.items[0]?.image ? getArtworkCandidates(section.items[0].image, '500x500') : []),
                  ...section.items.slice(1, 6).flatMap((s) => (s.image ? getArtworkCandidates(s.image, '500x500') : [])),
                ]
                const coverUrl = coverCandidates[0] || ''

                return (
                  <motion.div
                    key={section.id}
                    className="snap-start shrink-0 w-[130px] sm:w-[155px] md:w-[175px]"
                    initial={{ opacity: 0, y: 15 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: (playlists.length + idx) * 0.02 }}
                  >
                    <Link to={`/playlist/curated-${section.id}`} className="album-card block">
                      <div
                        className="album-card-image-wrap"
                        style={{ border: '1px solid var(--border)' }}
                      >
                        {coverUrl ? (
                          <ArtworkImage
                            src={coverUrl}
                            fallbackSrcs={coverCandidates.slice(1)}
                            alt={section.title}
                            className="album-card-image"
                            sizes="(max-width: 640px) 130px, 175px"
                          />
                        ) : (
                          <div
                            className="album-card-image flex items-center justify-center"
                            style={{ background: 'var(--bg-elevated)' }}
                          >
                            <ListMusic size={40} style={{ color: 'var(--text-muted)' }} />
                          </div>
                        )}
                      </div>
                      <h3 className="album-card-title mt-2 truncate">
                        {cleanPlaylistTitle(section.title)}
                      </h3>
                      <p
                        className="album-card-artist flex items-center gap-2 mt-1 text-xs"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <span>{section.items.length || 0} songs</span>
                        <span
                          style={{
                            background: 'rgba(255,255,255,0.1)',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            fontSize: '9px',
                            textTransform: 'uppercase',
                            letterSpacing: '1px',
                          }}
                        >
                          Curated
                        </span>
                      </p>
                    </Link>
                  </motion.div>
                )
              })}

              {/* Create Playlist Button */}
              <motion.div
                className="snap-start shrink-0 w-[130px] sm:w-[155px] md:w-[175px]"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: (playlists.length + genericSections.length) * 0.02 }}
              >
                <button
                  type="button"
                  onClick={() => setIsModalOpen(true)}
                  className="album-card block w-full text-left"
                  style={{ background: 'transparent', padding: 0 }}
                >
                  <div
                    className="album-card-image-wrap flex items-center justify-center transition-colors"
                    style={{
                      border: '1px dashed var(--border)',
                      background: 'var(--bg-elevated)',
                    }}
                  >
                    <Plus size={44} className="text-white/40" />
                  </div>
                  <h3 className="album-card-title mt-2">Create Playlist</h3>
                </button>
              </motion.div>
            </>
          )}
        </div>

        <button
          className="hidden sm:flex absolute right-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 items-center justify-center rounded-full bg-black/40 backdrop-blur-md text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/60 shadow-lg"
          onClick={() => scroll('right')}
          aria-label="Scroll right"
        >
          <ChevronRight size={24} />
        </button>
      </div>

      <PlaylistModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </section>
  )
}
