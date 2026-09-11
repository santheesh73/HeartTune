import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Play, Pause } from 'lucide-react'
import type { TopResult } from '../lib/search/types'
import { usePlayer } from '../context/PlayerContext'
import ArtworkImage from './ArtworkImage'

interface TopResultCardProps {
  topResult: TopResult
}

export default function TopResultCard({ topResult }: TopResultCardProps) {
  const navigate = useNavigate()
  const { currentSong, isPlaying, playSong, togglePlay } = usePlayer()

  const isSong = topResult.type === 'song' && Boolean(topResult.song)
  const isCurrentSong = isSong && currentSong?.id === topResult.song?.id
  const isArtist = topResult.type === 'artist'

  const handleCardClick = () => {
    if (isSong && topResult.song) {
      if (isCurrentSong) {
        togglePlay()
      } else {
        playSong(topResult.song, [topResult.song])
      }
      return
    }

    if (topResult.type === 'artist') {
      navigate(`/artist/${topResult.id}`)
      return
    }

    if (topResult.type === 'album') {
      navigate(`/album/${topResult.id}`)
      return
    }

    if (topResult.type === 'playlist') {
      navigate(`/playlist/${topResult.id}`)
      return
    }
  }

  const handlePlayClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (isSong && topResult.song) {
      if (isCurrentSong) {
        togglePlay()
      } else {
        playSong(topResult.song, [topResult.song])
      }
    } else {
      handleCardClick()
    }
  }

  const badgeColorClass =
    topResult.type === 'song'
      ? 'top-result-badge-song'
      : topResult.type === 'artist'
      ? 'top-result-badge-artist'
      : topResult.type === 'album'
      ? 'top-result-badge-album'
      : 'top-result-badge-playlist'

  return (
    <motion.div
      className="top-result-card group"
      onClick={handleCardClick}
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -4 }}
      transition={{ duration: 0.2 }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          handleCardClick()
        }
      }}
    >
      <div className={`top-result-image-wrap ${isArtist ? 'rounded-full' : 'rounded-lg'}`}>
        {topResult.imageUrl ? (
          <ArtworkImage
            src={topResult.imageUrl}
            alt={topResult.title}
            className={`top-result-image ${isArtist ? 'rounded-full' : 'rounded-lg'}`}
            sizes="128px"
            priority
          />
        ) : (
          <div className={`top-result-image-fallback ${isArtist ? 'rounded-full' : 'rounded-lg'}`}>
            <span>{topResult.title.slice(0, 1).toUpperCase()}</span>
          </div>
        )}
      </div>

      <div className="top-result-meta">
        <h2 className="top-result-title">{topResult.title}</h2>
        <p className="top-result-subtitle">
          <span className={`top-result-badge ${badgeColorClass}`}>{topResult.subtitle}</span>
        </p>
      </div>

      <motion.button
        type="button"
        className="top-result-play-btn"
        aria-label={`Play ${topResult.title}`}
        onClick={handlePlayClick}
        whileHover={{ scale: 1.08 }}
        whileTap={{ scale: 0.94 }}
      >
        {isCurrentSong && isPlaying ? (
          <Pause size={22} fill="currentColor" />
        ) : (
          <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />
        )}
      </motion.button>
    </motion.div>
  )
}
