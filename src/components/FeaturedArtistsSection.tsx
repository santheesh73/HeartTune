import React, { useRef } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ChevronLeft, ChevronRight, Mic2, User } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { searchArtists } from '../api/saavn'
import { SPECIFIC_ARTISTS } from '../services/recommendationService'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from './ArtworkImage'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'
import type { Artist } from '../types'

interface FeaturedArtistItem {
  id: string
  name: string
  role: string
  imageUrl?: string
  fallbackImages?: string[]
}

const CACHE_KEY = 'hearttune:featured-artists-v2'

export default function FeaturedArtistsSection() {
  const sliderRef = useRef<HTMLDivElement>(null)

  const { data: artists = [] } = useQuery<FeaturedArtistItem[]>({
    queryKey: ['home-featured-artists'],
    queryFn: async () => {
      try {
        const fetched = await Promise.all(
          SPECIFIC_ARTISTS.map(async (item) => {
            try {
              const res = await searchArtists(item.artist, 1, 1)
              const firstResult: Artist | undefined = res.results?.[0]
              if (firstResult) {
                const candidates = getArtworkCandidates(firstResult.image, '500x500')
                return {
                  id: firstResult.id,
                  name: firstResult.name || item.artist,
                  role: firstResult.role || 'Artist',
                  imageUrl: candidates[0],
                  fallbackImages: candidates.slice(1),
                }
              }
            } catch {
              // ignore single artist search error
            }
            return {
              id: item.id.replace('more_', ''),
              name: item.artist,
              role: 'Artist',
            }
          })
        )

        const valid = fetched.filter(Boolean) as FeaturedArtistItem[]
        if (valid.length > 0) {
          writeOfflineCache(CACHE_KEY, valid)
        }
        return valid
      } catch {
        return readOfflineCache<FeaturedArtistItem[]>(CACHE_KEY, [])
      }
    },
    initialData: () => readOfflineCache<FeaturedArtistItem[]>(CACHE_KEY, []),
    staleTime: 60 * 60 * 1000, // 1 hour
    gcTime: 24 * 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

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

  if (artists.length === 0) return null

  return (
    <section className="mt-8 mb-6 relative group" aria-label="Featured Artists">
      <div className="flex items-center justify-between gap-4 mb-4 px-4 sm:px-6">
        <div className="flex-1 min-w-0">
          <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-white/90 drop-shadow-sm flex items-center gap-2">
            <Mic2 size={22} className="text-rose-500" />
            <span>Artists You Love</span>
          </h2>
          <p className="text-xs sm:text-sm text-white/50 mt-0.5">Top composers, producers, and vocalists</p>
        </div>
      </div>

      <div className="relative">
        <button
          className="hidden sm:flex absolute left-2 top-[calc(50%-16px)] -translate-y-1/2 z-10 w-8 h-8 items-center justify-center rounded-full bg-black/60 backdrop-blur-md text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/80 hover:scale-105 shadow-lg border border-white/10 cursor-pointer"
          onClick={() => scroll('left')}
          aria-label="Scroll left"
        >
          <ChevronLeft size={20} />
        </button>

        <div
          ref={sliderRef}
          className="flex overflow-x-auto gap-4 sm:gap-6 px-4 sm:px-6 pb-4 pt-1 snap-x snap-mandatory hide-scrollbar"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {artists.map((artist, idx) => (
            <motion.div
              key={artist.id || idx}
              className="snap-start shrink-0 w-[110px] sm:w-[130px] md:w-[140px]"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.03 }}
            >
              <Link
                to={`/artist/${artist.id}`}
                className="group flex flex-col items-center text-center focus:outline-none"
              >
                {/* Circular Avatar */}
                <div className="relative aspect-square w-full rounded-full overflow-hidden bg-neutral-900 border-2 border-white/10 group-hover:border-rose-500/60 shadow-lg group-hover:shadow-rose-600/20 transition-all duration-300 group-hover:scale-105">
                  {artist.imageUrl ? (
                    <ArtworkImage
                      src={artist.imageUrl}
                      fallbackSrcs={artist.fallbackImages}
                      alt={artist.name}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-110"
                      sizes="(max-width: 640px) 110px, (max-width: 1024px) 130px, 140px"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-neutral-800 text-white/40">
                      <User size={36} />
                    </div>
                  )}
                </div>

                {/* Name & Role */}
                <h3 className="mt-2.5 text-xs sm:text-sm font-semibold text-white/90 group-hover:text-rose-400 transition-colors truncate w-full">
                  {artist.name}
                </h3>
                <span className="text-[11px] text-white/45 capitalize">
                  {artist.role || 'Artist'}
                </span>
              </Link>
            </motion.div>
          ))}
        </div>

        <button
          className="hidden sm:flex absolute right-2 top-[calc(50%-16px)] -translate-y-1/2 z-10 w-8 h-8 items-center justify-center rounded-full bg-black/60 backdrop-blur-md text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/80 hover:scale-105 shadow-lg border border-white/10 cursor-pointer"
          onClick={() => scroll('right')}
          aria-label="Scroll right"
        >
          <ChevronRight size={20} />
        </button>
      </div>
    </section>
  )
}
