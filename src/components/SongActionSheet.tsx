import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Play,
  Pause,
  ListStart,
  ListPlus,
  ListMusic,
  Heart,
  Download,
  Trash2,
  Share2,
  Check,
  X,
  Loader2,
  Disc3,
  User,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { Song } from '../types'
import { usePlayer } from '../context/PlayerContext'
import { useLibrary } from '../context/LibraryContext'
import { triggerQueueToast } from '../utils/queueToast'
import { getArtistNames, getSong, searchArtists, searchAlbums } from '../api/saavn'
import { formatDuration } from '../utils/format'
import SongArtwork from './SongArtwork'

export interface SongActionSheetProps {
  isOpen: boolean
  onClose: () => void
  song: Song
  queue?: Song[]
  onPlay?: () => void
  onAddToPlaylist?: () => void
  onRemove?: () => void
  removeTitle?: string
  hideHeart?: boolean
}

export default function SongActionSheet({
  isOpen,
  onClose,
  song,
  queue,
  onPlay,
  onAddToPlaylist,
  onRemove,
  removeTitle = 'Remove song',
  hideHeart = false,
}: SongActionSheetProps) {
  const navigate = useNavigate()
  const {
    currentSong,
    isPlaying,
    togglePlay,
    playSong,
    playSongNext,
    addToQueue,
  } = usePlayer()

  const {
    isLiked,
    toggleLike,
    isDownloaded,
    isDownloadedInsideApp,
    isDownloadedLocally,
    downloadingIds,
    openDownloadChooser,
  } = useLibrary()

  const [copied, setCopied] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [navigatingArtist, setNavigatingArtist] = useState(false)
  const [navigatingAlbum, setNavigatingAlbum] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  // Lock body scroll while sheet is open
  useEffect(() => {
    if (!isOpen) return

    const originalOverflow = document.body.style.overflow
    const originalTouchAction = document.body.style.touchAction
    document.body.style.overflow = 'hidden'
    document.body.style.touchAction = 'none'

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = originalOverflow
      document.body.style.touchAction = originalTouchAction
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  if (!mounted || !song) return null

  const isCurrent = currentSong?.id === song.id
  const liked = isLiked(song.id)
  const isAppDownloaded = isDownloadedInsideApp ? isDownloadedInsideApp(song.id) : isDownloaded(song.id)
  const isLocalDownloaded = isDownloadedLocally ? isDownloadedLocally(song.id) : false
  const isAnyDownloaded = isAppDownloaded || isLocalDownloaded
  const isDownloading = downloadingIds.has(song.id)

  const albumName = typeof song.album === 'string' ? song.album : song.album?.name || ''
  const artistNames = getArtistNames(song)
  const primaryArtistId = song.artists?.primary?.[0]?.id
  const albumId = typeof song.album === 'object' && song.album?.id ? song.album.id : undefined

  // Handlers
  const handlePlayToggle = () => {
    if (isCurrent) {
      togglePlay()
    } else if (onPlay) {
      onPlay()
    } else {
      playSong(song, queue)
    }
    onClose()
  }

  const handlePlayNext = () => {
    playSongNext(song)
    triggerQueueToast({ song, status: 'added' })
    onClose()
  }

  const handleAddToQueue = () => {
    const queued = addToQueue(song)
    triggerQueueToast({ song, status: queued ? 'added' : 'already_in_queue' })
    onClose()
  }

  const handleToggleLike = async () => {
    await toggleLike(song)
  }

  const handleOpenAddToPlaylist = () => {
    onClose()
    if (onAddToPlaylist) {
      onAddToPlaylist()
    }
  }

  const handleOpenDownloadChooser = () => {
    onClose()
    openDownloadChooser(song)
  }

  const handleRemove = () => {
    onClose()
    if (onRemove) {
      onRemove()
    }
  }

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/search?q=${encodeURIComponent(song.name || '')}`
    const shareData = {
      title: song.name,
      text: `Listen to "${song.name}" by ${artistNames} on HeartTune!`,
      url: shareUrl,
    }

    if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare && navigator.canShare(shareData)) {
      try {
        await navigator.share(shareData)
        onClose()
        return
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return
      }
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl)
        setCopied(true)
        setTimeout(() => {
          setCopied(false)
          onClose()
        }, 1200)
      }
    } catch {
      // Ignore clipboard write failures
    }
  }

  const handleNavigateArtist = async () => {
    if (navigatingArtist) return
    setNavigatingArtist(true)

    try {
      let targetArtistId = primaryArtistId
      const primaryArtistName = song.artists?.primary?.[0]?.name || artistNames.split(',')[0].trim()

      const isDummyId = !targetArtistId || targetArtistId === '0' || targetArtistId === '1' || targetArtistId === song.id

      // 1. If ID is dummy or missing, try resolving from full song cache / API
      if (isDummyId && song.id) {
        try {
          const fullSong = await getSong(song.id)
          const resolved = fullSong?.artists?.primary?.[0]?.id
          if (resolved && resolved !== '0' && resolved !== '1') {
            targetArtistId = resolved
          }
        } catch {
          // ignore
        }
      }

      // 2. If still dummy, search for the artist by name
      if ((!targetArtistId || targetArtistId === '0' || targetArtistId === '1') && primaryArtistName && primaryArtistName !== 'Unknown Artist') {
        try {
          const searchRes = await searchArtists(primaryArtistName, 1, 5)
          if (searchRes?.results?.length) {
            const clean = primaryArtistName.toLowerCase().trim()
            const match = searchRes.results.find((a) => a.name.toLowerCase().trim() === clean) || searchRes.results[0]
            if (match?.id) {
              targetArtistId = match.id
            }
          }
        } catch {
          // ignore
        }
      }

      const finalArtistRef = targetArtistId && targetArtistId !== '0' && targetArtistId !== '1'
        ? targetArtistId
        : encodeURIComponent(primaryArtistName)

      if (finalArtistRef) {
        onClose()
        navigate(`/artist/${finalArtistRef}`)
      }
    } catch (err) {
      console.error('Failed to navigate to artist:', err)
    } finally {
      setNavigatingArtist(false)
    }
  }

  const handleNavigateAlbum = async () => {
    if (navigatingAlbum) return
    setNavigatingAlbum(true)

    try {
      let targetAlbumId = albumId
      const cleanAlbumName = albumName.trim()

      const isDummyAlbumId = !targetAlbumId || targetAlbumId === song.id || targetAlbumId === cleanAlbumName

      // 1. If ID is dummy or matching name, try resolving from full song cache / API
      if (isDummyAlbumId && song.id) {
        try {
          const fullSong = await getSong(song.id)
          const resolved = fullSong?.album?.id
          if (resolved && resolved !== fullSong.name && resolved !== cleanAlbumName) {
            targetAlbumId = resolved
          }
        } catch {
          // ignore
        }
      }

      // 2. If still dummy, search for the album by name
      if ((!targetAlbumId || targetAlbumId === song.id || targetAlbumId === cleanAlbumName) && cleanAlbumName && cleanAlbumName !== 'Unknown Album') {
        try {
          const searchRes = await searchAlbums(cleanAlbumName, 1, 5)
          if (searchRes?.results?.length) {
            const clean = cleanAlbumName.toLowerCase().trim()
            const match = searchRes.results.find((a) => a.name.toLowerCase().trim() === clean) || searchRes.results[0]
            if (match?.id) {
              targetAlbumId = match.id
            }
          }
        } catch {
          // ignore
        }
      }

      const finalAlbumRef = targetAlbumId && targetAlbumId !== cleanAlbumName && targetAlbumId !== song.id
        ? targetAlbumId
        : encodeURIComponent(cleanAlbumName)

      if (finalAlbumRef) {
        onClose()
        navigate(`/album/${finalAlbumRef}`)
      }
    } catch (err) {
      console.error('Failed to navigate to album:', err)
    } finally {
      setNavigatingAlbum(false)
    }
  }

  // Determine if this is Liked Songs page removal vs standard
  const isLikedRemoval = removeTitle.toLowerCase().includes('liked')

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          className="song-action-sheet-portal"
          role="dialog"
          aria-modal="true"
          aria-label={`Options for ${song.name}`}
        >
          {/* Backdrop overlay */}
          <motion.div
            className="song-action-sheet-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            onClick={onClose}
          />

          {/* Slide-Up Sheet Container */}
          <motion.div
            className="song-action-sheet-container"
            initial={{ y: '100%', opacity: 0.85 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0 }}
            transition={{
              type: 'spring',
              damping: 30,
              stiffness: 350,
              mass: 0.8,
            }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.55 }}
            onDragEnd={(_e, info) => {
              if (info.offset.y > 80 || info.velocity.y > 400) {
                onClose()
              }
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Grab / Drag handle */}
            <div className="song-action-sheet-handle-wrap" aria-hidden="true">
              <span className="song-action-sheet-handle" />
            </div>

            {/* Song Preview Header */}
            <div className="song-action-sheet-header">
              <div className="song-action-sheet-cover-wrap">
                <SongArtwork
                  images={song.image}
                  alt={song.name}
                  className="song-action-sheet-cover"
                  size="150x150"
                  songId={song.id}
                />
                {isCurrent && isPlaying && (
                  <div className="song-action-sheet-playing-badge" aria-label="Playing now">
                    <span />
                    <span />
                    <span />
                  </div>
                )}
              </div>

              <div className="song-action-sheet-meta">
                <h3 className="song-action-sheet-title" title={song.name}>
                  {song.name}
                </h3>
                <div className="song-action-sheet-artist-line">
                  <span className="song-action-sheet-artist truncate" title={artistNames}>
                    {artistNames}
                  </span>
                  {song.duration ? (
                    <>
                      <span className="song-action-sheet-dot">•</span>
                      <span className="song-action-sheet-duration">{formatDuration(song.duration)}</span>
                    </>
                  ) : null}
                  {isAnyDownloaded && (
                    <span className="song-action-sheet-offline-badge">Offline</span>
                  )}
                </div>
              </div>

              <button
                type="button"
                className="song-action-sheet-close-btn"
                onClick={onClose}
                aria-label="Close menu"
              >
                <X size={18} />
              </button>
            </div>

            <div className="song-action-sheet-divider" />

            {/* Action Options organized by clear human groups */}
            <div className="song-action-sheet-actions">
              {/* Group 1: Playback Actions */}
              <div className="song-action-sheet-group">
                {/* Play / Pause */}
                <button
                  type="button"
                  className="song-action-sheet-item"
                  onClick={handlePlayToggle}
                >
                  <span className="song-action-sheet-icon">
                    {isCurrent && isPlaying ? (
                      <Pause size={20} className="text-rose-500" fill="currentColor" />
                    ) : (
                      <Play size={20} className="text-emerald-400" fill="currentColor" />
                    )}
                  </span>
                  <span className="song-action-sheet-item-label">
                    {isCurrent && isPlaying ? 'Pause' : 'Play'}
                  </span>
                </button>

                {/* Play Next */}
                <button
                  type="button"
                  className="song-action-sheet-item"
                  onClick={handlePlayNext}
                >
                  <span className="song-action-sheet-icon">
                    <ListStart size={20} />
                  </span>
                  <span className="song-action-sheet-item-label">Play next</span>
                </button>

                {/* Add to Queue */}
                <button
                  type="button"
                  className="song-action-sheet-item"
                  onClick={handleAddToQueue}
                >
                  <span className="song-action-sheet-icon">
                    <ListPlus size={20} />
                  </span>
                  <span className="song-action-sheet-item-label">Add to queue</span>
                </button>
              </div>

              <div className="song-action-sheet-divider" />

              {/* Group 2: Library Actions */}
              <div className="song-action-sheet-group">
                {/* Add to Playlist */}
                <button
                  type="button"
                  className="song-action-sheet-item"
                  onClick={handleOpenAddToPlaylist}
                >
                  <span className="song-action-sheet-icon">
                    <ListMusic size={20} />
                  </span>
                  <span className="song-action-sheet-item-label">Add to playlist</span>
                </button>

                {/* Like / Unlike */}
                {!hideHeart && !isLikedRemoval && (
                  <button
                    type="button"
                    className="song-action-sheet-item"
                    onClick={handleToggleLike}
                  >
                    <span className="song-action-sheet-icon">
                      <Heart
                        size={20}
                        className={liked ? 'text-rose-500 fill-rose-500' : 'text-white/70'}
                      />
                    </span>
                    <span className="song-action-sheet-item-label">
                      {liked ? 'Liked' : 'Save to Liked Songs'}
                    </span>
                    {liked && <Check size={18} className="text-rose-500 song-action-sheet-check" />}
                  </button>
                )}

                {/* Download / Offline Options */}
                <button
                  type="button"
                  className="song-action-sheet-item"
                  onClick={handleOpenDownloadChooser}
                  disabled={isDownloading}
                >
                  <span className="song-action-sheet-icon">
                    {isDownloading ? (
                      <Loader2 size={20} className="animate-spin text-rose-500" />
                    ) : (
                      <Download size={20} className={isAnyDownloaded ? 'text-emerald-400' : 'text-white/70'} />
                    )}
                  </span>
                  <span className="song-action-sheet-item-label">
                    {isDownloading
                      ? 'Downloading...'
                      : isAnyDownloaded
                      ? 'Download options'
                      : 'Download song'}
                  </span>
                  {isAnyDownloaded && <Check size={18} className="text-emerald-400 song-action-sheet-check" />}
                </button>
              </div>

              <div className="song-action-sheet-divider" />

              {/* Group 3: Context & Discovery */}
              <div className="song-action-sheet-group">
                {/* View Artist */}
                {artistNames && artistNames !== 'Unknown Artist' && (
                  <button
                    type="button"
                    className="song-action-sheet-item"
                    onClick={handleNavigateArtist}
                    disabled={navigatingArtist}
                  >
                    <span className="song-action-sheet-icon">
                      {navigatingArtist ? (
                        <Loader2 size={20} className="animate-spin text-white/70" />
                      ) : (
                        <User size={20} />
                      )}
                    </span>
                    <span className="song-action-sheet-item-label">View artist</span>
                    <span className="song-action-sheet-item-trailing truncate">{artistNames}</span>
                  </button>
                )}

                {/* View Album */}
                {albumName && albumName !== 'Unknown Album' && (
                  <button
                    type="button"
                    className="song-action-sheet-item"
                    onClick={handleNavigateAlbum}
                    disabled={navigatingAlbum}
                  >
                    <span className="song-action-sheet-icon">
                      {navigatingAlbum ? (
                        <Loader2 size={20} className="animate-spin text-white/70" />
                      ) : (
                        <Disc3 size={20} />
                      )}
                    </span>
                    <span className="song-action-sheet-item-label">View album</span>
                    <span className="song-action-sheet-item-trailing truncate">{albumName}</span>
                  </button>
                )}

                {/* Share Song */}
                <button
                  type="button"
                  className="song-action-sheet-item"
                  onClick={handleShare}
                >
                  <span className="song-action-sheet-icon">
                    {copied ? (
                      <Check size={20} className="text-emerald-400" />
                    ) : (
                      <Share2 size={20} />
                    )}
                  </span>
                  <span className="song-action-sheet-item-label">
                    {copied ? 'Link copied!' : 'Share'}
                  </span>
                </button>
              </div>

              {/* Group 4: Destructive Action (if present) */}
              {onRemove && (
                <>
                  <div className="song-action-sheet-divider" />
                  <div className="song-action-sheet-group">
                    <button
                      type="button"
                      className="song-action-sheet-item destructive"
                      onClick={handleRemove}
                    >
                      <span className="song-action-sheet-icon text-rose-400">
                        <Trash2 size={20} />
                      </span>
                      <span className="song-action-sheet-item-label text-rose-400">
                        {removeTitle}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  )
}
