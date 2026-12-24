import { motion, AnimatePresence, useDragControls } from 'framer-motion'
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Shuffle,
  Repeat,
  Repeat1,
  Heart,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  ListMusic,
  Mic2,
  Sparkles,
  X,
  Trash2,
  ChevronDown,
  Image as ImageIcon,
} from 'lucide-react'
import { getArtistNames, getSongDuration } from '../api/saavn'
import { formatDuration } from '../utils/format'
import { extractSongTheme, getCachedSongTheme, fallbackTheme, type SongTheme } from '../utils/theme'
import { extractArtworkPalette } from '../services/playerPaletteService'
import { usePlayer, usePlayerProgress } from '../context/PlayerContext'
import { useExperience } from '../context/ExperienceContext'
import { lyricsService } from '../services/lyrics'
import { smartMixEngine } from '../services/smartmix/smartMixEngine'
import { detectMoodProfile } from '../services/mood/moodEngine'
import LyricsPanel from './LyricsPanel'
import { useLibrary } from '../context/LibraryContext'
import { useEffect, useState, useMemo, useCallback, memo, type CSSProperties } from 'react'
import { useIsMobile } from '../hooks/useIsMobile'
import { usePlayerHistory, type PlayerLayer } from '../hooks/usePlayerHistory'
import { getArtworkUrl } from '../utils/artwork'
import { subscribeOpenQueue } from '../utils/queueToast'
import type { Song } from '../types'
import SongArtwork from './SongArtwork'
import SortableQueueList from './SortableQueueList'
import DynamicPlayerBackground from './DynamicPlayerBackground'
import NowPlayingLiveLyrics from './NowPlayingLiveLyrics'

const DEFAULT_THEME: SongTheme = {
  accent: 'rgb(225, 29, 72)',
  accentLight: 'rgb(255, 68, 108)',
  accentDark: 'rgb(180, 18, 55)',
  accentSoft: 'rgba(225, 29, 72, 0.18)',
  accentGlow: 'rgba(225, 29, 72, 0.42)',
  accentContrast: '#ffffff',
  secondary: 'rgb(244, 63, 94)',
  secondaryGlow: 'rgba(244, 63, 94, 0.35)',
  surface: 'rgb(32, 14, 20)',
  surfaceStrong: 'rgb(14, 8, 11)',
  surfaceSoft: 'rgba(54, 20, 30, 0.55)',
}

/**
 * Isolated progress bar components:
 * Only these small leaf components subscribe to high-frequency progress updates (usePlayerProgress),
 * completely isolating playback ticking from the 1000+ line PlayerBar and preventing whole-player re-renders.
 */
const MobileMiniProgressBar = memo(function MobileMiniProgressBar({
  currentSong,
  seek,
}: {
  currentSong: Song
  seek: (t: number) => void
}) {
  const { progress, duration } = usePlayerProgress()
  const totalDuration = getSongDuration(currentSong, duration)
  const progressPct = totalDuration ? (progress / totalDuration) * 100 : 0

  return (
    <div
      className="progress-bar mobile-mini-progress"
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const pct = (e.clientX - rect.left) / rect.width
        seek(pct * totalDuration)
      }}
    >
      <div className="progress-fill" style={{ width: `${progressPct}%` }} />
    </div>
  )
})

const DesktopProgressBar = memo(function DesktopProgressBar({
  currentSong,
  seek,
}: {
  currentSong: Song
  seek: (t: number) => void
}) {
  const { progress, duration } = usePlayerProgress()
  const totalDuration = getSongDuration(currentSong, duration)
  const progressPct = totalDuration ? (progress / totalDuration) * 100 : 0

  return (
    <div className="progress-bar-wrap">
      <span className="time">{formatDuration(progress)}</span>
      <div
        className="progress-bar"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          const pct = (e.clientX - rect.left) / rect.width
          seek(pct * totalDuration)
        }}
      >
        <div className="progress-fill" style={{ width: `${progressPct}%` }}>
          <div className="progress-thumb" />
        </div>
      </div>
      <span className="time">{formatDuration(totalDuration)}</span>
    </div>
  )
})

const FullscreenProgressBar = memo(function FullscreenProgressBar({
  currentSong,
  seek,
  showLyrics,
}: {
  currentSong: Song
  seek: (t: number) => void
  showLyrics: boolean
}) {
  const { progress, duration } = usePlayerProgress()
  const totalDuration = getSongDuration(currentSong, duration)
  const progressPct = totalDuration ? (progress / totalDuration) * 100 : 0

  return (
    <div className="player-fullscreen-progress">
      <div className="player-fullscreen-progress-row">
        <span className="time">{formatDuration(progress)}</span>
        <div
          className="progress-bar player-fullscreen-progress-bar"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const pct = (e.clientX - rect.left) / rect.width
            seek(pct * totalDuration)
          }}
        >
          <div className="progress-fill" style={{ width: `${progressPct}%` }}>
            <div className="progress-thumb" />
          </div>
        </div>
        <span className="time">{formatDuration(totalDuration)}</span>
      </div>
      {!showLyrics && (
        <div className="player-fullscreen-times" aria-hidden="true">
          <span className="time">{formatDuration(progress)}</span>
          <span className="time">{formatDuration(totalDuration)}</span>
        </div>
      )}
    </div>
  )
})

export default function PlayerBar() {
  const isMobile = useIsMobile()
  const {
    currentSong,
    queue,
    queueIndex,
    isPlaying,
    volume,
    shuffle,
    repeat,
    addToQueue,
    playQueueAt,
    removeFromQueue,
    clearQueue,
    reorderQueue,
    togglePlay,
    playNext,
    playPrev,
    seek,
    setVolume,
    toggleShuffle,
    toggleRepeat,
    isPlayerExpanded: expanded,
    setIsPlayerExpanded: setExpanded,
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

  const {
    palette,
    isSmartMixEnabled,
    toggleSmartMix,
    currentMood,
    isSmartMoodEnabled,
  } = useExperience()

  const [muted, setMuted] = useState(false)
  const [prevVolume, setPrevVolume] = useState(volume)
  const [vibeLoading, setVibeLoading] = useState(false)

  const handleContinueVibe = useCallback(async () => {
    if (!currentSong) return
    setVibeLoading(true)
    try {
      const vibeTracks = await smartMixEngine.getNextVibeTracks(
        {
          currentSong,
          queue,
          queueIndex,
        },
        6
      )
      for (const track of vibeTracks) {
        addToQueue(track)
      }
    } catch (err) {
      console.warn('[PlayerBar] Failed to continue vibe:', err)
    } finally {
      setVibeLoading(false)
    }
  }, [currentSong, queue, queueIndex, addToQueue])

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // Other sites that embed or open the app must not control the player.
      if (event.currentTarget === window && event.origin !== window.location.origin) return
      if (event.data?.type === 'OPEN_PLAYER') {
        setExpanded(true)
      }
    }
    navigator.serviceWorker?.addEventListener('message', handleMessage)
    window.addEventListener('message', handleMessage)
    return () => {
      navigator.serviceWorker?.removeEventListener('message', handleMessage)
      window.removeEventListener('message', handleMessage)
    }
  }, [setExpanded])
  const image = currentSong ? getArtworkUrl(currentSong.image, '150x150') : ''
  const fullscreenImage = currentSong ? getArtworkUrl(currentSong.image, '500x500') : image
  const [theme, setTheme] = useState<SongTheme>(() => {
    const art = currentSong ? getArtworkUrl(currentSong.image, '150x150') || getArtworkUrl(currentSong.image, '500x500') : ''
    const cached = currentSong ? getCachedSongTheme(art, `${currentSong.id}-${currentSong.name}`) : null
    return cached || DEFAULT_THEME
  })
  const [showQueue, setShowQueue] = useState(false)
  const [showFullscreenQueue, setShowFullscreenQueue] = useState(false)
  const [showLyrics, setShowLyrics] = useState(false)
  const [sheetExpanded, setSheetExpanded] = useState(false)
  const sheetDragControls = useDragControls()

  const showLayers = useCallback((layers: PlayerLayer[]) => {
    setExpanded(layers.includes('player'))
    setShowLyrics(layers.includes('lyrics'))
    setShowFullscreenQueue(layers.includes('queue'))
    if (!layers.includes('queue')) setSheetExpanded(false)
  }, [setExpanded])
  usePlayerHistory(
    { player: expanded && Boolean(currentSong), queue: showFullscreenQueue, lyrics: showLyrics },
    showLayers
  )

  const upcomingQueue = useMemo(() => {
    return queue
      .filter((_, index) => index > queueIndex)
      .map((song, i) =>
        song._queueUid
          ? song
          : { ...song, _queueUid: `${song.id}-queue-${queueIndex + 1 + i}` }
      )
  }, [queue, queueIndex])

  // Prefetch lyrics and color themes for the immediate next track in queue (Section 37)
  useEffect(() => {
    if (upcomingQueue.length > 0 && upcomingQueue[0]) {
      const nextSong = upcomingQueue[0]
      void lyricsService.prefetchNextTrackLyrics(nextSong)
      const nextArt = getArtworkUrl(nextSong.image, '150x150') || getArtworkUrl(nextSong.image, '500x500')
      if (nextArt) {
        void extractSongTheme(nextArt, `${nextSong.id}-${nextSong.name}`)
        void extractArtworkPalette(nextArt, nextSong.id, nextSong.name)
      }
      void detectMoodProfile(nextSong)
    }
  }, [upcomingQueue])

  const handleReorderQueue = (newUpcoming: Song[]) => {
    const previousAndCurrent = queue.slice(0, queueIndex + 1)
    reorderQueue([...previousAndCurrent, ...newUpcoming])
  }

  const handleShuffleQueue = () => {
    if (upcomingQueue.length > 1) {
      const shuffled = [...upcomingQueue]
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        const temp = shuffled[i]
        shuffled[i] = shuffled[j]
        shuffled[j] = temp
      }
      handleReorderQueue(shuffled)
    }
    if (!shuffle) {
      toggleShuffle()
    }
  }

  useEffect(() => {
    if (!expanded) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (showLyrics) {
          setShowLyrics(false)
        } else if (showFullscreenQueue) {
          setShowFullscreenQueue(false)
          setSheetExpanded(false)
        } else {
          setExpanded(false)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    document.body.style.overflow = 'hidden'

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = ''
    }
  }, [expanded, showLyrics, showFullscreenQueue, setExpanded])

  useEffect(() => {
    return subscribeOpenQueue(() => {
      if (isMobile) {
        setExpanded(true)
        setShowFullscreenQueue(true)
      } else {
        setShowQueue(true)
      }
    })
  }, [isMobile, setExpanded])

  useEffect(() => {
    if (!currentSong) return

    const art = image || fullscreenImage || ''
    const seed = `${currentSong.id}-${currentSong.name}`

    // Synchronous immediate cache hit (0ms) or safe brand fallback (never lime green)
    const cached = getCachedSongTheme(art, seed)
    if (cached) {
      setTheme(cached)
    } else {
      setTheme(fallbackTheme(seed))
    }

    let cancelled = false

    const updateTheme = async () => {
      const nextTheme = await extractSongTheme(art, seed)
      if (!cancelled) setTheme(nextTheme)
    }

    void updateTheme()

    return () => {
      cancelled = true
    }
  }, [currentSong, image, fullscreenImage])

  if (!currentSong) return null
  const liked = isLiked(currentSong.id)
  const isAppDownloaded = isDownloadedInsideApp
    ? isDownloadedInsideApp(currentSong.id)
    : isDownloaded(currentSong.id)
  const isLocalDownloaded = isDownloadedLocally ? isDownloadedLocally(currentSong.id) : false
  const isCurrentSongDownloading = downloadingIds.has(currentSong.id)

  const toggleMute = () => {
    if (muted) {
      setVolume(prevVolume > 0 ? prevVolume : 0.8)
      setMuted(false)
    } else {
      setPrevVolume(volume > 0 ? volume : 0.8)
      setVolume(0)
      setMuted(true)
    }
  }

  const activeTheme = currentSong ? theme : DEFAULT_THEME
  const themedStyle = {
    '--song-accent': activeTheme.accent || palette?.accent,
    '--song-accent-light': activeTheme.accentLight || palette?.primaryCrest || activeTheme.accent,
    '--song-accent-dark': activeTheme.accentDark || palette?.darkBase || activeTheme.accent,
    '--song-accent-soft': activeTheme.accentSoft || palette?.ambientGlow,
    '--song-accent-glow': activeTheme.accentGlow || palette?.accentGlow,
    '--song-accent-contrast': activeTheme.accentContrast || palette?.contrastText || '#ffffff',
    '--song-secondary': activeTheme.secondary || palette?.secondary || activeTheme.accent,
    '--song-secondary-glow': activeTheme.secondaryGlow || palette?.secondaryGlow || activeTheme.accentGlow,
    '--song-surface': activeTheme.surface,
    '--song-surface-strong': activeTheme.surfaceStrong,
    '--song-surface-soft': activeTheme.surfaceSoft || activeTheme.surface,
  } as CSSProperties

  return (
    <AnimatePresence>
      <>
        <motion.footer
          className="player-bar"
          style={themedStyle}
          initial={{ y: 100 }}
          animate={{ y: 0 }}
          exit={{ y: 100 }}
        >
          {isMobile ? (
            <div className="mobile-mini-player">
              <div
                className="mobile-mini-player-card"
                role="button"
                tabIndex={0}
                onClick={() => setExpanded(true)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    setExpanded(true)
                  }
                }}
              >
                <SongArtwork
                  images={currentSong.image}
                  alt={`${currentSong.name} album artwork`}
                  className="player-thumb mobile-mini-thumb"
                  size="150x150"
                  loading="eager"
                  songId={currentSong.id}
                />
                <div className="player-track-info mobile-mini-info">
                  <p className="player-title">{currentSong.name}</p>
                  <p className="player-artist">{getArtistNames(currentSong)}</p>
                </div>
                <div className="mobile-mini-actions">
                  <button
                    className={`icon-btn mobile-mini-like ${liked ? 'liked' : ''}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      void toggleLike(currentSong)
                    }}
                    aria-label={liked ? 'Remove from liked songs' : 'Like song'}
                  >
                    <Heart size={20} fill={liked ? 'currentColor' : 'none'} />
                  </button>
                  <motion.button
                    className="play-btn-main mobile-mini-play"
                    onClick={(event) => {
                      event.stopPropagation()
                      togglePlay()
                    }}
                    whileHover={{ scale: 1.04 }}
                    whileTap={{ scale: 0.95 }}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                  >
                    {isPlaying ? (
                      <Pause size={24} fill="currentColor" />
                    ) : (
                      <Play size={24} fill="currentColor" />
                    )}
                  </motion.button>
                </div>
              </div>

              <MobileMiniProgressBar currentSong={currentSong} seek={seek} />
            </div>
          ) : (
            <>
              <div className="player-track">
                <SongArtwork
                  images={currentSong.image}
                  alt={`${currentSong.name} album artwork`}
                  className="player-thumb"
                  size="150x150"
                  loading="eager"
                  songId={currentSong.id}
                />
                <div
                  className="player-track-info"
                  role="button"
                  tabIndex={0}
                  onClick={() => setExpanded(true)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setExpanded(true)
                    }
                  }}
                >
                  <p className="player-title">{currentSong.name}</p>
                  <p className="player-artist">{getArtistNames(currentSong)}</p>
                </div>
                <button className="icon-btn mobile-expand-btn" onClick={() => setExpanded(true)} title="Expand player">
                  <Maximize2 size={18} />
                </button>
                <button
                  className={`icon-btn ${
                    isAppDownloaded
                      ? 'downloaded'
                      : isLocalDownloaded
                      ? 'downloaded-local'
                      : ''
                  }`}
                  onClick={() => openDownloadChooser(currentSong)}
                  disabled={isCurrentSongDownloading}
                  title={
                    isAppDownloaded && isLocalDownloaded
                      ? 'Downloaded in app & on device'
                      : isAppDownloaded
                      ? 'Available offline in Hearttune'
                      : isLocalDownloaded
                      ? 'Saved on device'
                      : 'Download'
                  }
                  aria-label={`Download options for ${currentSong.name}`}
                >
                  {isCurrentSongDownloading ? (
                    <Loader2 size={18} className="spin" />
                  ) : (
                    <Download size={18} />
                  )}
                </button>
                <button
                  className={`icon-btn ${liked ? 'liked' : ''}`}
                  onClick={() => void toggleLike(currentSong)}
                  title={liked ? 'Remove from liked' : 'Like'}
                  aria-label={liked ? 'Remove from liked' : 'Like'}
                >
                  <Heart size={18} fill={liked ? 'currentColor' : 'none'} />
                </button>
              </div>

              <div className="player-controls">
                <div className="player-buttons">
                  <button
                    className={`icon-btn shuffle-btn ${shuffle ? 'active' : ''}`}
                    onClick={toggleShuffle}
                    title={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
                    aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
                  >
                    <Shuffle size={18} />
                    {shuffle && <span className="shuffle-dot" />}
                  </button>
                  <button className="icon-btn" onClick={playPrev} title="Previous" aria-label="Previous">
                    <SkipBack size={20} fill="currentColor" />
                  </button>
                  <motion.button
                    className="play-btn-main"
                    onClick={togglePlay}
                    whileHover={{ scale: 1.08 }}
                    whileTap={{ scale: 0.95 }}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                  >
                    {isPlaying ? (
                      <Pause size={24} fill="currentColor" />
                    ) : (
                      <Play size={24} fill="currentColor" />
                    )}
                  </motion.button>
                  <button className="icon-btn" onClick={playNext} title="Next" aria-label="Next">
                    <SkipForward size={20} fill="currentColor" />
                  </button>
                    <button
                      className={`icon-btn repeat-btn ${repeat !== 'off' ? 'active' : ''} ${repeat === 'one' ? 'repeat-one' : ''}`}
                      onClick={toggleRepeat}
                      title={
                        repeat === 'one'
                          ? 'Repeat: Current track (Click to turn off)'
                          : repeat === 'all'
                          ? 'Repeat: Entire queue (Click to repeat current track)'
                          : 'Repeat: Off (Click to repeat entire queue)'
                      }
                      aria-label={
                        repeat === 'one'
                          ? 'Repeat current track'
                          : repeat === 'all'
                          ? 'Repeat entire queue'
                          : 'Repeat off'
                      }
                    >
                      {repeat === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}
                      {repeat !== 'off' && <span className="repeat-dot" />}
                    </button>
                </div>

                <DesktopProgressBar currentSong={currentSong} seek={seek} />
              </div>

              <div className="player-extra">
                <button className="icon-btn" onClick={() => setExpanded(true)} title="Expand player" aria-label="Expand player">
                  <Maximize2 size={18} />
                </button>
                <button
                  className={`icon-btn ${showLyrics ? 'active' : ''}`}
                  onClick={() => {
                    setExpanded(true)
                    setShowLyrics(true)
                  }}
                  title="Lyrics"
                  aria-label="Lyrics"
                >
                  <Mic2 size={18} />
                </button>
                <button className={`icon-btn ${showQueue ? 'active' : ''}`} onClick={() => setShowQueue((value) => !value)} title="Queue" aria-label="Queue">
                  <ListMusic size={18} />
                </button>
                <button className="icon-btn" onClick={toggleMute} title={muted ? 'Unmute' : 'Mute'} aria-label={muted ? 'Unmute' : 'Mute'}>
                  {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    setVolume(parseFloat(e.target.value))
                    setMuted(false)
                  }}
                  className="volume-slider"
                  style={{
                    background: `linear-gradient(to right, var(--song-accent, var(--red-primary)) 0%, var(--song-accent, var(--red-primary)) ${(muted ? 0 : volume) * 100}%, rgba(255, 255, 255, 0.16) ${(muted ? 0 : volume) * 100}%, rgba(255, 255, 255, 0.16) 100%)`,
                  }}
                  aria-label="Volume"
                />
              </div>
            </>
          )}

          {showQueue ? (
            <div className="player-queue-panel">
              <div className="player-queue-header">
                <span>Up Next</span>
                <div className="flex items-center gap-2">
                  <span>{upcomingQueue.length} songs</span>
                  <button
                    type="button"
                    className={`player-queue-header-action-btn ${isSmartMixEnabled ? 'active' : ''}`}
                    onClick={toggleSmartMix}
                    title={isSmartMixEnabled ? 'Smart Mix: Active (Continues the vibe)' : 'Smart Mix: Off'}
                  >
                    <Sparkles size={13} />
                    <span className="hidden sm:inline">Smart Mix</span>
                  </button>
                  {upcomingQueue.length > 0 && (
                    <button
                      type="button"
                      className={`player-queue-header-action-btn ${shuffle ? 'active' : ''}`}
                      onClick={handleShuffleQueue}
                      title="Shuffle queue"
                    >
                      <Shuffle size={13} />
                    </button>
                  )}
                  {upcomingQueue.length > 0 && (
                    <button
                      type="button"
                      className="player-queue-header-action-btn"
                      onClick={clearQueue}
                      title="Clear queue"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
              {upcomingQueue.length ? (
                <SortableQueueList
                  items={upcomingQueue}
                  queueIndex={queueIndex}
                  onReorder={handleReorderQueue}
                  onPlaySong={(actualIndex) => playQueueAt(actualIndex)}
                  onRemoveSong={(actualIndex) => removeFromQueue(actualIndex)}
                  className="player-queue-list"
                />
              ) : (
                <p className="player-queue-empty">Add songs to queue from any song card or row.</p>
              )}
            </div>
          ) : null}
        </motion.footer>

        <AnimatePresence>
          {expanded && (
            <motion.div
              className="player-fullscreen"
              style={themedStyle}
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            >
              <div className="player-fullscreen-bg" aria-hidden="true">
                <DynamicPlayerBackground song={currentSong} artworkUrl={fullscreenImage || image} theme={activeTheme} dimmed={showLyrics} />
              </div>

              <div className="player-fullscreen-content-wrapper w-full flex flex-col justify-between">
                {showLyrics ? (
                  <div className="player-fullscreen-topbar player-fullscreen-topbar-lyrics">
                    <button
                      className="icon-btn fullscreen-minimize-btn"
                      onClick={() => setShowLyrics(false)}
                      title="Back to Now Playing"
                      aria-label="Back to Now Playing"
                    >
                      <ChevronDown size={24} color="white" />
                    </button>
                    <div className="player-fullscreen-header-text player-lyrics-header-text">
                      <p className="lyrics-header-title">{currentSong.name}</p>
                      <p className="lyrics-header-artist">{getArtistNames(currentSong)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        className="icon-btn fullscreen-lyrics-btn active"
                        onClick={() => setShowLyrics(false)}
                        title="Show album artwork"
                        aria-label="Show album artwork"
                      >
                        <ImageIcon size={20} color="var(--song-accent-light, #ff446c)" />
                      </button>
                      <button
                        className={`icon-btn fullscreen-queue-btn ${showFullscreenQueue ? 'active' : ''}`}
                        onClick={() => setShowFullscreenQueue((v) => !v)}
                        title={showFullscreenQueue ? 'Close queue' : 'View queue'}
                        aria-label={showFullscreenQueue ? 'Close queue' : 'View queue'}
                      >
                        <ListMusic size={20} color="white" />
                        {upcomingQueue.length > 0 && (
                          <span className="fullscreen-queue-badge">{upcomingQueue.length}</span>
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="player-fullscreen-topbar">
                    <button
                      className="icon-btn fullscreen-minimize-btn"
                      onClick={() => {
                        setExpanded(false)
                        setShowFullscreenQueue(false)
                        setSheetExpanded(false)
                      }}
                      title="Minimize player"
                      aria-label="Minimize player"
                    >
                      <Minimize2 size={24} color="white" />
                    </button>
                    <div className="player-fullscreen-header-text">
                      <p className="kicker">Playing From:</p>
                      <p className="context">{currentSong.album?.name || 'HeartTune'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        className={`icon-btn fullscreen-lyrics-btn ${showLyrics ? 'active' : ''}`}
                        onClick={() => setShowLyrics((v) => !v)}
                        title={showLyrics ? 'Close lyrics' : 'View lyrics'}
                        aria-label={showLyrics ? 'Close lyrics' : 'View lyrics'}
                      >
                        <Mic2 size={22} color={showLyrics ? 'var(--song-accent-light, #ff446c)' : 'white'} />
                      </button>
                      <button
                        className={`icon-btn fullscreen-queue-btn ${showFullscreenQueue ? 'active' : ''}`}
                        onClick={() => setShowFullscreenQueue((v) => !v)}
                        title={showFullscreenQueue ? 'Close queue' : 'View queue'}
                        aria-label={showFullscreenQueue ? 'Close queue' : 'View queue'}
                      >
                        <ListMusic size={22} color="white" />
                        {upcomingQueue.length > 0 && (
                          <span className="fullscreen-queue-badge">{upcomingQueue.length}</span>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className={`player-fullscreen-main w-full flex flex-col flex-1 min-h-0 mx-auto ${
                    showLyrics ? 'player-fullscreen-main-lyrics max-w-[820px]' : 'max-w-[540px]'
                  }`}
                >
                  {showLyrics ? (
                    <div className="player-fullscreen-stage !p-0 !overflow-hidden flex-1 min-h-0 w-full flex flex-col">
                      <LyricsPanel isOpen={showLyrics} onClose={() => setShowLyrics(false)} />
                    </div>
                  ) : (
                    <>
                      <div className="player-fullscreen-stage">
                        <div className="player-fullscreen-middle flex-1">
                          <motion.div
                            className="player-fullscreen-art-shell"
                            animate={{ scale: [1, 1.015, 1] }}
                            transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
                            whileHover={{ scale: 1.05 }}
                          >
                            <SongArtwork
                              images={currentSong.image}
                              alt={`${currentSong.name} album artwork`}
                              className="player-fullscreen-artwork"
                              size="500x500"
                              loading="eager"
                              songId={currentSong.id}
                            />
                          </motion.div>
                        </div>
                      </div>

                      <NowPlayingLiveLyrics
                        song={currentSong}
                        isPlaying={isPlaying}
                        onOpenLyrics={() => setShowLyrics(true)}
                        className="mb-3"
                      />

                      <div className="player-fullscreen-info-row">
                        <div className="player-fullscreen-middle-info">
                          <h2 className="title">{currentSong.name}</h2>
                          <div className="player-fullscreen-subtitle-row flex items-center gap-2 mt-1 w-full min-w-0">
                            <p className="artist truncate min-w-0 flex-1">{getArtistNames(currentSong)}</p>
                            {currentMood && isSmartMoodEnabled && (
                              <span className="player-fullscreen-mood-pill shrink-0">
                                {currentMood.atmosphere} • {currentMood.mood}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="player-fullscreen-actions">
                          <button
                            className={`icon-btn fullscreen-download-btn ${
                              isAppDownloaded
                                ? 'downloaded'
                                : isLocalDownloaded
                                ? 'downloaded-local'
                                : ''
                            }`}
                            onClick={(event) => {
                              event.stopPropagation()
                              openDownloadChooser(currentSong)
                            }}
                            disabled={isCurrentSongDownloading}
                            title={
                              isAppDownloaded && isLocalDownloaded
                                ? 'Downloaded in app & on device'
                                : isAppDownloaded
                                ? 'Available offline in Hearttune'
                                : isLocalDownloaded
                                ? 'Saved on device'
                                : 'Download'
                            }
                            aria-label={`Download options for ${currentSong.name}`}
                          >
                            {isCurrentSongDownloading ? (
                              <Loader2 size={20} className="spin" />
                            ) : (
                              <Download size={20} />
                            )}
                          </button>
                          <button
                            className={`icon-btn fullscreen-heart-btn ${liked ? 'liked' : ''}`}
                            onClick={() => void toggleLike(currentSong)}
                            title={liked ? 'Remove from liked' : 'Like song'}
                            aria-label={liked ? 'Remove from liked' : 'Like song'}
                          >
                            <Heart size={20} fill={liked ? 'currentColor' : 'none'} />
                          </button>
                          {/* fullscreen-visualizer-btn removed per user request */}
                        </div>
                      </div>
                    </>
                  )}

                  <div className={`player-fullscreen-bottom ${showLyrics ? 'player-fullscreen-bottom-lyrics' : ''}`}>

                    <FullscreenProgressBar currentSong={currentSong} seek={seek} showLyrics={showLyrics} />

                    <div className="player-fullscreen-controls">
                      <button
                        className={`icon-btn control-btn shuffle-btn ${shuffle ? 'active' : ''}`}
                        onClick={toggleShuffle}
                        title={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
                        aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
                      >
                        <Shuffle size={showLyrics ? 20 : 24} />
                        {shuffle && <span className="shuffle-dot" />}
                      </button>
                      <button className="icon-btn control-btn" onClick={playPrev}>
                        <SkipBack size={showLyrics ? 24 : 30} fill="white" color="white" />
                      </button>
                      <motion.button
                        className="play-btn-circle"
                        onClick={togglePlay}
                        whileHover={{ scale: 1.05 }}
                        whileTap={{ scale: 0.96 }}
                      >
                        {isPlaying ? (
                          <Pause size={showLyrics ? 28 : 34} fill="currentColor" color="currentColor" />
                        ) : (
                          <Play size={showLyrics ? 28 : 34} fill="currentColor" color="currentColor" />
                        )}
                      </motion.button>
                      <button className="icon-btn control-btn" onClick={playNext}>
                        <SkipForward size={showLyrics ? 24 : 30} fill="white" color="white" />
                      </button>
                      <button
                        className={`icon-btn control-btn repeat-btn ${repeat !== 'off' ? 'active' : ''} ${repeat === 'one' ? 'repeat-one' : ''}`}
                        onClick={toggleRepeat}
                        title={
                          repeat === 'one'
                            ? 'Repeat: Current track (Click to turn off)'
                            : repeat === 'all'
                            ? 'Repeat: Entire queue (Click to repeat current track)'
                            : 'Repeat: Off (Click to repeat entire queue)'
                        }
                        aria-label={
                          repeat === 'one'
                            ? 'Repeat current track'
                            : repeat === 'all'
                            ? 'Repeat entire queue'
                            : 'Repeat off'
                        }
                      >
                        {repeat === 'one' ? (
                          <Repeat1 size={showLyrics ? 20 : 24} />
                        ) : (
                          <Repeat size={showLyrics ? 20 : 24} />
                        )}
                        {repeat !== 'off' && <span className="repeat-dot" />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <AnimatePresence>
                {showFullscreenQueue && (
                  <>
                    <motion.div
                      className="player-fullscreen-queue-backdrop"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.22, ease: 'easeOut' }}
                      onClick={() => {
                        setShowFullscreenQueue(false)
                        setSheetExpanded(false)
                      }}
                    />
                    <motion.aside
                      className={`player-fullscreen-queue-drawer ${isMobile ? 'is-bottom-sheet' : ''} ${sheetExpanded ? 'is-expanded' : ''}`}
                      drag={isMobile ? 'y' : false}
                      dragControls={sheetDragControls}
                      dragListener={false}
                      dragConstraints={{ top: 0, bottom: 0 }}
                      dragElastic={{ top: 0.04, bottom: 0.7 }}
                      onDragEnd={(_e, info) => {
                        if (!isMobile) return

                        // Dragging down or swiping down to dismiss/shrink
                        if (info.offset.y > 90 || info.velocity.y > 320) {
                          if (sheetExpanded && info.offset.y < 160 && info.velocity.y < 500) {
                            setSheetExpanded(false)
                          } else {
                            setShowFullscreenQueue(false)
                            setSheetExpanded(false)
                          }
                        } else if (info.offset.y < -40 || info.velocity.y < -280) {
                          // Dragging up or swiping up to expand
                          setSheetExpanded(true)
                        }
                      }}
                      initial={isMobile ? { y: '100%' } : { x: '100%' }}
                      animate={isMobile ? { y: 0 } : { x: 0 }}
                      exit={isMobile ? { y: '100%' } : { x: '100%' }}
                      transition={{
                        type: 'spring',
                        damping: 28,
                        stiffness: 260,
                        mass: 0.8,
                      }}
                    >
                      {/* Mobile drag handle zone */}
                      <div
                        className="fullscreen-queue-sheet-handle-zone"
                        onPointerDown={(e) => {
                          if (isMobile) sheetDragControls.start(e)
                        }}
                        onClick={() => {
                          if (isMobile) setSheetExpanded((v) => !v)
                        }}
                        title="Drag down to dismiss, tap to resize"
                        aria-label="Drag handle"
                      >
                        <div className="fullscreen-queue-sheet-pill" />
                      </div>

                      <div
                        className="fullscreen-queue-drawer-header"
                        onPointerDown={(e) => {
                          if ((e.target as HTMLElement).closest('button')) return
                          if (isMobile) sheetDragControls.start(e)
                        }}
                      >
                        <div className="fullscreen-queue-header-row">
                          <div className="fullscreen-queue-header-left">
                            <div className="fullscreen-queue-title-row flex items-center gap-2 min-w-0">
                              <ListMusic size={20} className="fullscreen-queue-header-icon shrink-0" />
                              <h3 className="fullscreen-queue-title">Queue</h3>
                              <span className="fullscreen-queue-pill-count shrink-0">
                                {upcomingQueue.length} {upcomingQueue.length === 1 ? 'song' : 'songs'}
                              </span>
                            </div>
                            <p className="fullscreen-queue-playing-context">
                              Playing {currentSong.album?.name || 'HeartTune'}
                            </p>
                          </div>
                          <div className="fullscreen-queue-header-actions">
                            <button
                              type="button"
                              className={`fullscreen-queue-shuffle-btn ${isSmartMixEnabled ? 'active' : ''}`}
                              onClick={toggleSmartMix}
                              title={isSmartMixEnabled ? 'Smart Mix: Active (Continues the vibe)' : 'Smart Mix: Off'}
                            >
                              <Sparkles size={14} />
                              <span className="fullscreen-queue-smartmix-text">Smart Mix</span>
                            </button>
                            {upcomingQueue.length > 0 && (
                              <button
                                type="button"
                                className={`fullscreen-queue-shuffle-btn ${shuffle ? 'active' : ''}`}
                                onClick={handleShuffleQueue}
                                title="Shuffle queue"
                              >
                                <Shuffle size={14} />
                                <span className="fullscreen-queue-btn-text-optional">Shuffle</span>
                              </button>
                            )}
                            {upcomingQueue.length > 0 && (
                              <button
                                type="button"
                                className="fullscreen-queue-clear-btn"
                                onClick={clearQueue}
                                title="Clear queue"
                              >
                                <Trash2 size={14} />
                                <span className="fullscreen-queue-btn-text-optional">Clear</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="icon-btn fullscreen-queue-close-btn"
                              onClick={() => {
                                setShowFullscreenQueue(false)
                                setSheetExpanded(false)
                              }}
                              title="Close queue"
                              aria-label="Close queue"
                            >
                              <X size={18} color="white" />
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="fullscreen-queue-drawer-content">
                        {/* Now Playing Section */}
                        <div className="fullscreen-queue-section">
                          <h4 className="fullscreen-queue-section-title">Now Playing</h4>
                          <div className="fullscreen-queue-item current">
                            <SongArtwork
                              images={currentSong.image}
                              alt={`${currentSong.name} album artwork`}
                              className="player-queue-thumb"
                              size="150x150"
                            />
                            <span className="player-queue-meta">
                              <strong className="text-[var(--song-accent,var(--color-primary))]">{currentSong.name}</strong>
                              <small>{getArtistNames(currentSong)}</small>
                            </span>
                            <div className="equalizer small">
                              <span /><span /><span />
                            </div>
                          </div>
                        </div>

                        {/* Up Next Section */}
                        <div className="fullscreen-queue-section">
                          <div className="flex items-center justify-between mb-2">
                            <h4 className="fullscreen-queue-section-title !mb-0">Up Next</h4>
                            {upcomingQueue.length > 0 && currentSong && (
                              <button
                                type="button"
                                className="flex items-center gap-1 text-[11px] font-semibold text-[var(--song-accent-light,#ff446c)] hover:underline active:scale-95 transition"
                                onClick={handleContinueVibe}
                                disabled={vibeLoading}
                                title="Add more contextually aligned songs to queue"
                              >
                                {vibeLoading ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                                <span>Add Vibe Songs</span>
                              </button>
                            )}
                          </div>
                          {upcomingQueue.length ? (
                            <SortableQueueList
                              items={upcomingQueue}
                              queueIndex={queueIndex}
                              onReorder={handleReorderQueue}
                              onPlaySong={(actualIndex) => playQueueAt(actualIndex)}
                              onRemoveSong={(actualIndex) => removeFromQueue(actualIndex)}
                              showIndex
                              className="fullscreen-queue-list"
                            />
                          ) : (
                            <div className="py-8 text-center px-4 rounded-2xl bg-white/[0.02] border border-white/5 my-2 flex flex-col items-center">
                              <p className="player-queue-empty mb-3">Your queue is empty.</p>
                              {currentSong && (
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold tracking-wide uppercase bg-[var(--song-accent,var(--color-primary))] text-white shadow-lg hover:brightness-110 active:scale-95 transition"
                                  onClick={handleContinueVibe}
                                  disabled={vibeLoading}
                                >
                                  {vibeLoading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                                  <span>Continue the Vibe</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.aside>
                  </>
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </>
    </AnimatePresence>
  )
}
