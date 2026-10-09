import React from 'react'
import { motion } from 'framer-motion'
import { Play, Pause, Shuffle, Heart, Sparkles, Disc3 } from 'lucide-react'
import type { Song } from '../types'
import { usePlayer } from '../context/PlayerContext'
import { useLibrary } from '../context/LibraryContext'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from './ArtworkImage'
import { getArtistNames } from '../api/saavn'

interface HomeHeroSpotlightProps {
  song: Song | null
  queue?: Song[]
}

export default function HomeHeroSpotlight({ song, queue = [] }: HomeHeroSpotlightProps) {
  const { currentSong, isPlaying, playSong, togglePlay } = usePlayer()
  const { isLiked, toggleLike } = useLibrary()

  if (!song) return null

  const isCurrent = currentSong?.id === song.id
  const isPlayingThis = isCurrent && isPlaying
  const candidateImages = getArtworkCandidates(song.image, '500x500')
  const artistName = getArtistNames(song) || 'Various Artists'
  const albumName = song.album?.name || ''
  const isSongLiked = isLiked(song.id)

  const handlePlay = () => {
    if (isCurrent) {
      togglePlay()
    } else {
      const playbackQueue = queue.length > 0 ? queue : [song]
      playSong(song, playbackQueue)
    }
  }

  const handleShuffle = () => {
    const playbackQueue = queue.length > 1 ? [...queue].sort(() => Math.random() - 0.5) : [song]
    playSong(playbackQueue[0] || song, playbackQueue)
  }

  return (
    <section className="px-4 sm:px-6 mb-8" aria-label="Featured music spotlight">
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-rose-950/40 via-neutral-900/80 to-neutral-950/90 border border-white/10 p-5 sm:p-6 md:p-8 backdrop-blur-md shadow-2xl group"
      >
        {/* Ambient atmospheric backdrop glow */}
        <div className="absolute -left-16 -top-16 w-72 h-72 bg-rose-600/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute right-0 bottom-0 w-80 h-80 bg-indigo-900/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col sm:flex-row items-center sm:items-stretch gap-5 sm:gap-7 md:gap-8">
          {/* High-res Artwork container */}
          <div className="relative shrink-0 w-36 h-36 sm:w-44 sm:h-44 md:w-52 md:h-52 rounded-xl sm:rounded-2xl overflow-hidden shadow-2xl border border-white/15 bg-neutral-900">
            {candidateImages[0] ? (
              <ArtworkImage
                src={candidateImages[0]}
                fallbackSrcs={candidateImages.slice(1)}
                alt={song.name}
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                sizes="(max-width: 640px) 144px, (max-width: 1024px) 176px, 208px"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-white/30">
                <Disc3 size={48} />
              </div>
            )}
          </div>

          {/* Editorial Content & Actions */}
          <div className="flex-1 min-w-0 flex flex-col justify-center text-center sm:text-left">
            {/* Pill Badge */}
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-600/20 border border-rose-500/30 text-rose-300 text-[11px] sm:text-xs font-semibold tracking-wider uppercase mb-2 sm:mb-2.5 mx-auto sm:mx-0 w-fit">
              <Sparkles size={13} className="text-rose-400" />
              <span>Featured Spotlight</span>
            </div>

            {/* Song Title */}
            <h2 className="text-xl sm:text-2xl md:text-3xl lg:text-4xl font-extrabold text-white tracking-tight leading-tight truncate">
              {song.name}
            </h2>

            {/* Artist & Album */}
            <p className="text-sm sm:text-base font-medium text-rose-300/90 mt-1 truncate">
              {artistName}
            </p>
            {albumName ? (
              <p className="text-xs sm:text-sm text-white/45 mt-0.5 truncate">
                From album &ldquo;{albumName}&rdquo;
              </p>
            ) : null}

            {/* Actions Row */}
            <div className="flex items-center justify-center sm:justify-start gap-3 mt-4 sm:mt-5">
              <motion.button
                whileHover={{ scale: 1.04 }}
                whileTap={{ scale: 0.96 }}
                onClick={handlePlay}
                className="px-5 sm:px-6 py-2.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs sm:text-sm shadow-lg shadow-rose-600/30 flex items-center gap-2 transition-colors cursor-pointer"
                aria-label={isPlayingThis ? 'Pause featured track' : 'Play featured track'}
              >
                {isPlayingThis ? (
                  <>
                    <Pause size={17} fill="currentColor" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play size={17} fill="currentColor" />
                    <span>Play Now</span>
                  </>
                )}
              </motion.button>

              <motion.button
                whileHover={{ scale: 1.04 }}
                whileTap={{ scale: 0.96 }}
                onClick={handleShuffle}
                className="px-4 py-2.5 rounded-full bg-white/10 hover:bg-white/15 text-white/90 font-medium text-xs sm:text-sm border border-white/10 flex items-center gap-2 backdrop-blur transition-colors cursor-pointer"
                aria-label="Shuffle recommendations"
              >
                <Shuffle size={16} />
                <span className="hidden xs:inline sm:inline">Shuffle</span>
              </motion.button>

              <motion.button
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.9 }}
                onClick={() => toggleLike(song)}
                className={`w-10 h-10 rounded-full border border-white/10 flex items-center justify-center transition-colors cursor-pointer ${
                  isSongLiked
                    ? 'bg-rose-600/20 text-rose-500 border-rose-500/40'
                    : 'bg-white/5 hover:bg-white/10 text-white/70 hover:text-white'
                }`}
                aria-label={isSongLiked ? 'Unlike song' : 'Like song'}
              >
                <Heart size={18} fill={isSongLiked ? 'currentColor' : 'none'} />
              </motion.button>
            </div>
          </div>
        </div>
      </motion.div>
    </section>
  )
}
