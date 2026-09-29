import React, { useRef, useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ChevronLeft, ChevronRight, ListMusic, Plus } from 'lucide-react'
import { getGenericSections, type HomeSection } from '../services/recommendationService'
import { usePlaylists } from '../hooks/usePlaylists'
import { useLanguage } from '../context/LanguageContext'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from './ArtworkImage'
import PlaylistCover from './PlaylistCover'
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
    <section className="mt-6 mb-4 relative group">
      <div className="flex items-center justify-between gap-4 mb-3 px-4 sm:px-6">
        <div className="flex-1 min-w-0">
          <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-white/90 drop-shadow-sm flex items-center gap-2">
            <ListMusic size={22} className="text-rose-500" />
            <span>Your Playlists</span>
          </h2>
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
          className="hidden sm:flex absolute left-2 top-[calc(50%-16px)] -translate-y-1/2 z-10 w-8 h-8 items-center justify-center rounded-full bg-black/60 backdrop-blur-md text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/80 hover:scale-105 shadow-lg border border-white/10"
          onClick={() => scroll('left')}
          aria-label="Scroll left"
        >
          <ChevronLeft size={20} />
        </button>

        <div
          ref={sliderRef}
          className="flex overflow-x-auto gap-3 sm:gap-4 px-4 sm:px-6 pb-2 pt-1 snap-x snap-mandatory hide-scrollbar"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {loading && genericSections.length === 0 ? (
            Array.from({ length: 7 }).map((_, i) => (
              <div
                key={i}
                className="snap-start shrink-0 w-[112px] sm:w-[128px] md:w-[138px]"
              >
                <div className="skeleton-row w-full aspect-square rounded-lg" />
                <div className="skeleton-row h-3.5 w-3/4 mt-2 rounded" />
                <div className="skeleton-row h-2.5 w-1/2 mt-1 rounded" />
              </div>
            ))
          ) : (
            <>
              {/* User Playlists */}
              {playlists.map((pl, idx) => (
                <motion.div
                  key={pl.id}
                  className="snap-start shrink-0 w-[112px] sm:w-[128px] md:w-[138px]"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.02 }}
                >
                  <Link to={`/playlist/${pl.id}`} className="group block focus:outline-none">
                    <div className="relative aspect-square w-full rounded-lg overflow-hidden bg-neutral-900 border border-white/5 shadow-md">
                      <PlaylistCover
                        name={pl.name}
                        coverImage={pl.cover_image}
                        coverImages={pl.cover_images}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                        sizes="(max-width: 640px) 112px, 138px"
                        fallbackIconSize={32}
                      />
                    </div>
                    <div className="mt-2 min-w-0">
                      <h3 className="text-xs sm:text-sm font-semibold text-white/90 group-hover:text-white transition-colors truncate leading-tight">
                        {pl.name}
                      </h3>
                      <p className="mt-0.5 text-[11px] sm:text-xs text-white/50 flex items-center gap-1.5 truncate leading-tight">
                        <span>{pl.songCount || 0} songs</span>
                        {pl.is_public && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-medium tracking-wide uppercase bg-white/10 text-white/60">
                            Public
                          </span>
                        )}
                      </p>
                    </div>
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
                    className="snap-start shrink-0 w-[112px] sm:w-[128px] md:w-[138px]"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: (playlists.length + idx) * 0.02 }}
                  >
                    <Link to={`/playlist/curated-${section.id}`} className="group block focus:outline-none">
                      <div className="relative aspect-square w-full rounded-lg overflow-hidden bg-neutral-900 border border-white/5 shadow-md">
                        {coverUrl ? (
                          <ArtworkImage
                            src={coverUrl}
                            fallbackSrcs={coverCandidates.slice(1)}
                            alt={section.title}
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                            sizes="(max-width: 640px) 112px, 138px"
                          />
                        ) : (
                          <div
                            className="w-full h-full flex items-center justify-center bg-white/5"
                          >
                            <ListMusic size={32} style={{ color: 'var(--text-muted)' }} />
                          </div>
                        )}
                      </div>
                      <div className="mt-2 min-w-0">
                        <h3 className="text-xs sm:text-sm font-semibold text-white/90 group-hover:text-white transition-colors truncate leading-tight">
                          {cleanPlaylistTitle(section.title)}
                        </h3>
                        <p className="mt-0.5 text-[11px] sm:text-xs text-white/50 flex items-center gap-1.5 truncate leading-tight">
                          <span>{section.items.length || 0} songs</span>
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-medium tracking-wide uppercase bg-white/10 text-white/60">
                            Curated
                          </span>
                        </p>
                      </div>
                    </Link>
                  </motion.div>
                )
              })}

              {/* Create Playlist Button */}
              <motion.div
                className="snap-start shrink-0 w-[112px] sm:w-[128px] md:w-[138px]"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: (playlists.length + genericSections.length) * 0.02 }}
              >
                <button
                  type="button"
                  onClick={() => setIsModalOpen(true)}
                  className="group block w-full text-left focus:outline-none"
                >
                  <div className="aspect-square w-full rounded-lg border border-dashed border-white/20 bg-white/5 flex items-center justify-center group-hover:border-rose-500/50 group-hover:bg-rose-500/10 transition-all shadow-md">
                    <Plus size={32} className="text-white/40 group-hover:text-rose-400 group-hover:scale-110 transition-all" />
                  </div>
                  <div className="mt-2 min-w-0">
                    <h3 className="text-xs sm:text-sm font-semibold text-white/90 group-hover:text-white transition-colors truncate leading-tight">
                      Create Playlist
                    </h3>
                    <p className="mt-0.5 text-[11px] sm:text-xs text-white/50 truncate leading-tight">
                      New playlist
                    </p>
                  </div>
                </button>
              </motion.div>
            </>
          )}
        </div>

        <button
          className="hidden sm:flex absolute right-2 top-[calc(50%-16px)] -translate-y-1/2 z-10 w-8 h-8 items-center justify-center rounded-full bg-black/60 backdrop-blur-md text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/80 hover:scale-105 shadow-lg border border-white/10"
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
