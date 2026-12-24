import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Heart, Download, Loader2, Trash2, Plus, ListStart, ListEnd, ListPlus, Play, Pause, MoreVertical } from 'lucide-react'
import { getArtistNames } from '../api/saavn'
import { formatDuration } from '../utils/format'
import type { Song } from '../types'
import { usePlayer } from '../context/PlayerContext'
import { useLibrary } from '../context/LibraryContext'
import { triggerQueueToast } from '../utils/queueToast'
import SongArtwork from './SongArtwork'
import AddToPlaylistModal from './AddToPlaylistModal'
import SongActionSheet from './SongActionSheet'

interface SongRowProps {
  song: Song
  index: number
  queue?: Song[]
  showActions?: boolean
  showMobileDownload?: boolean
  showMobileRemove?: boolean
  hideDesktopDownload?: boolean
  hideDesktopRemove?: boolean
  compactDesktopActions?: boolean
  showCompactQueue?: boolean
  hideAddToQueue?: boolean
  hideHeart?: boolean
  hideIndex?: boolean
  removeTitle?: string
  onRemove?: () => void
  onDownloadComplete?: () => void
  onPlay?: (song: Song) => void
}

export default function SongRow({
  song,
  index,
  queue,
  showActions = true,
  showMobileDownload = false,
  showMobileRemove = false,
  hideDesktopDownload = false,
  hideDesktopRemove = false,
  compactDesktopActions = false,
  showCompactQueue = false,
  hideHeart = false,
  hideIndex = false,
  removeTitle = 'Remove from playlist',
  onRemove,
  onDownloadComplete,
  onPlay,
}: SongRowProps) {
  const { playSong, addToQueue, playSongNext, playSongLater, currentSong, isPlaying, togglePlay, loadingSongId } = usePlayer()
  const {
    isLiked,
    toggleLike,
    isDownloaded,
    isDownloadedInsideApp,
    isDownloadedLocally,
    downloadingIds,
    openDownloadChooser,
  } = useLibrary()
  const [swipeEnabled, setSwipeEnabled] = useState(false)
  const [isOverThreshold, setIsOverThreshold] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [isAddToPlaylistModalOpen, setIsAddToPlaylistModalOpen] = useState(false)
  const [isActionSheetOpen, setIsActionSheetOpen] = useState(false)
  const [resolvedDuration, setResolvedDuration] = useState<number>(() => Number(song.duration) || 0)

  useEffect(() => {
    const cur = Number(song.duration) || 0
    if (cur > 0) {
      setResolvedDuration(cur)
      return
    }

    let active = true
    void (async () => {
      try {
        const { getDownload, getAudioDurationFromBlob } = await import('../utils/downloads')
        const entry = await getDownload(song.id)
        if (!active) return
        if (entry) {
          const d = Number(entry.duration) || Number(entry.song?.duration) || 0
          if (d > 0) {
            setResolvedDuration(d)
            return
          }
          if (entry.blob) {
            const probed = await getAudioDurationFromBlob(entry.blob)
            if (probed > 0 && active) {
              setResolvedDuration(probed)
              const { updateDownloadDuration } = await import('../utils/downloads')
              void updateDownloadDuration(song.id, probed)
            }
          }
        }
      } catch {
        // Fallback
      }
    })()

    return () => {
      active = false
    }
  }, [song.id, song.duration])

  const isCurrent = currentSong?.id === song.id
  const isResolving = loadingSongId === song.id
  const liked = isLiked(song.id)
  const isAppDownloaded = isDownloadedInsideApp ? isDownloadedInsideApp(song.id) : isDownloaded(song.id)
  const isLocalDownloaded = isDownloadedLocally ? isDownloadedLocally(song.id) : false
  const downloading = downloadingIds.has(song.id)

  const handlePlay = () => {
    if (isCurrent) {
      togglePlay()
    } else if (onPlay) {
      onPlay(song)
    } else {
      playSong(song, queue)
    }
  }

  useEffect(() => {
    if (typeof window === 'undefined') return

    const updateSwipeState = () => {
      const hasTouch = window.matchMedia('(pointer: coarse)').matches
      const isNarrow = window.innerWidth <= 900
      setSwipeEnabled(hasTouch || isNarrow)
    }

    updateSwipeState()
    window.addEventListener('resize', updateSwipeState)

    return () => {
      window.removeEventListener('resize', updateSwipeState)
    }
  }, [])

  const handleQueueGesture = () => {
    const queued = addToQueue(song)
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(22)
      } catch {
        // Ignore vibration errors or unsupported platforms
      }
    }
    triggerQueueToast({
      song,
      status: queued ? 'added' : 'already_in_queue',
    })
  }

  const handlePlayNext = (e: React.MouseEvent) => {
    e.stopPropagation()
    playSongNext(song)
    triggerQueueToast({ song, status: 'added' })
  }

  const handlePlayLater = (e: React.MouseEvent) => {
    e.stopPropagation()
    playSongLater(song)
    triggerQueueToast({ song, status: 'added' })
  }

  const handleDownload = (e?: React.MouseEvent) => {
    e?.stopPropagation()
    openDownloadChooser(song)
    onDownloadComplete?.()
  }

  return (
    <div className="song-row-swipe-wrapper">
      <div
        className={`song-row-swipe-bg ${isDragging ? 'is-dragging' : ''} ${isOverThreshold ? 'over-threshold' : ''}`}
        style={{ display: isDragging ? 'flex' : 'none' }}
        aria-hidden="true"
      >
        <div className="song-row-swipe-icon-box">
          <ListPlus size={22} className="song-row-swipe-icon" />
        </div>
      </div>

      <motion.div
        className={`song-row ${isCurrent ? 'active' : ''} ${hideIndex ? 'no-index' : ''} ${swipeEnabled ? 'swipe-enabled' : ''} ${showMobileDownload ? 'mobile-download-row' : ''} ${showMobileRemove ? 'mobile-remove-row' : ''}`}
        initial={{ opacity: 0, x: -10 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: index * 0.03 }}
        onClick={handlePlay}
        drag={swipeEnabled ? 'x' : false}
        dragConstraints={{ left: 0, right: 110 }}
        dragElastic={0.08}
        dragDirectionLock
        dragSnapToOrigin
        onDragStart={() => setIsDragging(true)}
        onDrag={(_event, info) => {
          if (info.offset.x > 5 && !isDragging) {
            setIsDragging(true)
          }
          if (info.offset.x >= 70 && !isOverThreshold) {
            setIsOverThreshold(true)
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
              try {
                navigator.vibrate(12)
              } catch {
                // Ignore vibration errors or unsupported platforms
              }
            }
          } else if (info.offset.x < 70 && isOverThreshold) {
            setIsOverThreshold(false)
          }
        }}
        onDragEnd={(_event, info) => {
          setIsDragging(false)
          setIsOverThreshold(false)
          if (swipeEnabled && info.offset.x >= 70) {
            handleQueueGesture()
          }
        }}
      >

      {!hideIndex && (
        <span className="song-row-index">
          {isResolving ? (
            <div className="index-number flex items-center justify-center">
              <Loader2 size={16} className="animate-spin text-rose-500" />
            </div>
          ) : isCurrent && isPlaying ? (
            <>
              <div className="equalizer index-number">
                <span /><span /><span />
              </div>
              <button type="button" className="play-icon-btn" aria-label="Pause song">
                <Pause size={16} fill="currentColor" />
              </button>
            </>
          ) : (
            <>
              <span className="index-number">{index + 1}</span>
              <button type="button" className="play-icon-btn" aria-label="Play song">
                <Play size={16} fill="currentColor" />
              </button>
            </>
          )}
        </span>
      )}

      <div className="song-row-info">
        <div className="song-row-thumb-wrap flex-shrink-0">
          <SongArtwork images={song.image} alt={`${song.name || 'Song'} album artwork`} className="song-row-thumb" size="150x150" songId={song.id} loading={index < 4 ? 'eager' : 'lazy'} />
          {hideIndex && (
            isResolving ? (
              <div className="song-row-thumb-overlay is-resolving" aria-hidden="true">
                <Loader2 size={16} className="animate-spin text-rose-500" />
              </div>
            ) : isCurrent && isPlaying ? (
              <div className="song-row-thumb-overlay is-playing" aria-label="Now playing">
                <div className="equalizer">
                  <span /><span /><span />
                </div>
              </div>
            ) : (
              <div className="song-row-thumb-overlay hover-play" aria-hidden="true">
                <Play size={16} fill="currentColor" />
              </div>
            )
          )}
        </div>
        <div className="song-row-text min-w-0">
          {/* For the keyboard. The click goes up to the row, which plays the song. */}
          <button
            type="button"
            className={`song-row-title ${isCurrent ? 'playing' : ''}`}
            title={song.name || ''}
            aria-label={`${isCurrent && isPlaying ? 'Pause' : 'Play'} ${song.name || 'song'}`}
          >
            {song.name || ''}
          </button>
          <p className="song-row-artist" title={getArtistNames(song)}>{getArtistNames(song)}</p>
        </div>
      </div>

      <span className="song-row-album">{typeof song.album === 'string' ? song.album : song.album?.name || ''}</span>
      <span className="song-row-duration">{formatDuration(resolvedDuration || song.duration)}</span>

      <div className="song-row-actions-cell">
        {/* Mobile action bar with three dots options button */}
        <div className="song-row-mobile-actions">
        {showMobileDownload ? (
          <button
            className={`icon-btn song-row-mobile-download ${isAppDownloaded ? 'downloaded' : isLocalDownloaded ? 'downloaded-local' : ''}`}
            onClick={(event) => {
              event.stopPropagation()
              handleDownload(event)
            }}
            disabled={downloading}
            title={
              isAppDownloaded && isLocalDownloaded
                ? 'Downloaded in app & on device'
                : isAppDownloaded
                ? 'Available offline in Hearttune'
                : isLocalDownloaded
                ? 'Saved on device'
                : 'Download'
            }
            aria-label={`Download options for ${song.name}`}
          >
            {downloading ? (
              <Loader2 size={18} className="spin" />
            ) : (
              <Download size={18} />
            )}
          </button>
        ) : null}

        {showMobileRemove && onRemove ? (
          <button
            className="icon-btn song-row-mobile-remove"
            onClick={(event) => {
              event.stopPropagation()
              onRemove()
            }}
            title={removeTitle}
            aria-label={`${removeTitle}: ${song.name}`}
          >
            <Trash2 size={18} />
          </button>
        ) : null}

        <button
          type="button"
          className="icon-btn song-row-more-btn"
          onClick={(event) => {
            event.stopPropagation()
            setIsActionSheetOpen(true)
          }}
          title="More options"
          aria-label={`More options for ${song.name}`}
        >
          <MoreVertical size={18} />
        </button>
      </div>

      {showActions && (
        <div className="song-row-actions">
          {(!compactDesktopActions || showCompactQueue) && (
            <>
              <button
                className="icon-btn"
                onClick={handlePlayNext}
                title="Play Next"
                aria-label={`Play ${song.name} next`}
              >
                <ListStart size={18} />
              </button>
              <button
                className="icon-btn"
                onClick={handlePlayLater}
                title="Play Later"
                aria-label={`Play ${song.name} later`}
              >
                <ListEnd size={18} />
              </button>
            </>
          )}

          {!compactDesktopActions && (
            <>
              <button
                className="icon-btn"
                onClick={(e) => {
                  e.stopPropagation()
                  setIsAddToPlaylistModalOpen(true)
                }}
                title="Add to playlist"
                aria-label={`Add ${song.name} to playlist`}
              >
                <Plus size={18} />
              </button>
              {!hideHeart && (
                <button
                  className={`icon-btn ${liked ? 'liked' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    void toggleLike(song)
                  }}
                  title={liked ? 'Remove from liked' : 'Like'}
                  aria-label={liked ? `Remove ${song.name} from liked` : `Like ${song.name}`}
                >
                  <Heart size={18} fill={liked ? 'currentColor' : 'none'} />
                </button>
              )}
            </>
          )}

          {onRemove && !hideDesktopRemove ? (
            <button
              className="icon-btn"
              onClick={(event) => {
                event.stopPropagation()
                onRemove()
              }}
              title={removeTitle}
              aria-label={`${removeTitle}: ${song.name}`}
            >
              <Trash2 size={18} />
            </button>
          ) : null}

          {hideDesktopRemove ? null : hideDesktopDownload ? null : (
            <button
              className={`icon-btn ${isAppDownloaded ? 'downloaded' : isLocalDownloaded ? 'downloaded-local' : ''}`}
              onClick={(event) => {
                event.stopPropagation()
                handleDownload(event)
              }}
              disabled={downloading}
              title={
                isAppDownloaded && isLocalDownloaded
                  ? 'Downloaded in app & on device'
                  : isAppDownloaded
                  ? 'Available offline in Hearttune'
                  : isLocalDownloaded
                  ? 'Saved on device'
                  : 'Download'
              }
              aria-label={`Download options for ${song.name}`}
            >
              {downloading ? (
                <Loader2 size={18} className="spin" />
              ) : (
                <Download size={18} />
              )}
            </button>
          )}

          <button
            type="button"
            className="icon-btn song-row-desktop-more"
            onClick={(e) => {
              e.stopPropagation()
              setIsActionSheetOpen(true)
            }}
            title="More options"
            aria-label={`More options for ${song.name}`}
          >
            <MoreVertical size={18} />
          </button>
        </div>
      )}
      </div>

      {isAddToPlaylistModalOpen && (
        <AddToPlaylistModal
          isOpen={isAddToPlaylistModalOpen}
          onClose={() => setIsAddToPlaylistModalOpen(false)}
          song={song}
        />
      )}

      <SongActionSheet
        isOpen={isActionSheetOpen}
        onClose={() => setIsActionSheetOpen(false)}
        song={song}
        queue={queue}
        onPlay={onPlay ? () => onPlay(song) : undefined}
        onAddToPlaylist={() => setIsAddToPlaylistModalOpen(true)}
        onRemove={onRemove}
        removeTitle={removeTitle}
        hideHeart={hideHeart}
      />
    </motion.div>
  </div>
  )
}
