import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Play, Pause, Loader2 } from 'lucide-react'
import type { TopResult } from '../lib/search/types'
import type { Song, Album, Artist } from '../types'
import { usePlayer } from '../context/PlayerContext'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from './ArtworkImage'

interface TopResultCardProps {
  topResult: TopResult
}

export default function TopResultCard({ topResult }: TopResultCardProps) {
  const navigate = useNavigate()
  const { currentSong, isPlaying, playSong, playSongFromSearch, togglePlay, loadingSongId } = usePlayer()

  const isArtist = topResult.type === 'artist'
  const resolvedSong = (topResult.song || (topResult.type === 'song' ? (topResult.item as Song) : null)) || null
  const isSong = topResult.type === 'song' && Boolean(resolvedSong)
  const isCurrentSong = isSong && currentSong?.id === resolvedSong?.id
  const isResolving = isSong && Boolean(resolvedSong && loadingSongId === resolvedSong.id)

  const songImage = resolvedSong?.image
  const albumImage = topResult.album?.image || (topResult.type === 'album' ? (topResult.item as Album)?.image : undefined)
  const artistImage = topResult.artist?.image || (topResult.type === 'artist' ? (topResult.item as Artist)?.image : undefined)

  const fallbackCandidates =
    songImage
      ? getArtworkCandidates(songImage, '500x500').slice(1)
      : albumImage
      ? getArtworkCandidates(albumImage, '500x500').slice(1)
      : artistImage
      ? getArtworkCandidates(artistImage, '500x500').slice(1)
      : []

  const handleCardClick = () => {
    if (isSong && resolvedSong) {
      if (isCurrentSong) {
        togglePlay()
      } else {
        if (playSongFromSearch) {
          playSongFromSearch(resolvedSong)
        } else {
          playSong(resolvedSong, [resolvedSong])
        }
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
    if (isSong && resolvedSong) {
      if (isCurrentSong) {
        togglePlay()
      } else {
        if (playSongFromSearch) {
          playSongFromSearch(resolvedSong)
        } else {
          playSong(resolvedSong, [resolvedSong])
        }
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
            fallbackSrcs={fallbackCandidates}
            alt={topResult.title || ''}
            className={`top-result-image ${isArtist ? 'rounded-full' : 'rounded-lg'}`}
            sizes="128px"
            priority
          />
        ) : (
          <div className={`top-result-image-fallback ${isArtist ? 'rounded-full' : 'rounded-lg'}`}>
            <span>{((topResult.title || 'M').slice(0, 1) || 'M').toUpperCase()}</span>
          </div>
        )}
      </div>

      <div className="top-result-meta">
        <h2 className="top-result-title">{topResult.title || ''}</h2>
        <p className="top-result-subtitle">
          <span className={`top-result-badge ${badgeColorClass}`}>{topResult.subtitle || ''}</span>
        </p>
      </div>

      <motion.button
        type="button"
        className="top-result-play-btn"
        aria-label={`Play ${topResult.title || 'music'}`}
        onClick={handlePlayClick}
        whileHover={{ scale: 1.08 }}
        whileTap={{ scale: 0.94 }}
      >
        {isResolving ? (
          <Loader2 size={22} className="animate-spin text-white" />
        ) : isCurrentSong && isPlaying ? (
          <Pause size={22} fill="currentColor" />
        ) : (
          <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />
        )}
      </motion.button>
    </motion.div>
  )
}
