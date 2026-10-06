import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Mic2, Loader2, RotateCcw, AlertCircle, WifiOff } from 'lucide-react'
import { usePlayer, usePlayerProgress } from '../context/PlayerContext'
import { lyricsService, type NormalizedLyrics, findActiveLyricIndex } from '../services/lyrics'
import { getArtistNames } from '../api/saavn'
import SongArtwork from './SongArtwork'

interface LyricsPanelProps {
  isOpen: boolean
  onClose: () => void
  containerClassName?: string
}

export default function LyricsPanel({ isOpen, onClose, containerClassName }: LyricsPanelProps) {
  const { currentSong, seek } = usePlayer()
  const { progress } = usePlayerProgress()

  const [lyrics, setLyrics] = useState<NormalizedLyrics | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isOffline, setIsOffline] = useState(false)
  const [userScrolled, setUserScrolled] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const activeLineRef = useRef<HTMLParagraphElement>(null)
  const userScrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Track the ID of the song currently displayed to eliminate race conditions
  const currentSongIdRef = useRef<string | null>(null)

  // Determine current active lyric line using binary search
  const activeIndex = useMemo(() => {
    if (!lyrics?.synced || !lyrics.lines.length) return -1
    return findActiveLyricIndex(lyrics.lines, progress * 1000)
  }, [lyrics, progress])

  // Fetch or retrieve lyrics from cache
  const loadLyrics = useCallback(async (songId: string, force = false) => {
    if (!currentSong || currentSong.id !== songId) return

    if (force) {
      lyricsService.invalidateTrackLyrics(songId)
    }

    setLoading(true)
    setError(null)
    setIsOffline(typeof navigator !== 'undefined' && !navigator.onLine)

    try {
      const data = await lyricsService.getLyricsForSong(currentSong)

      // Ensure response matches currently playing song
      if (currentSongIdRef.current === songId) {
        setLyrics(data)
        if (!data) {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setIsOffline(true)
          }
        }
      }
    } catch {
      if (currentSongIdRef.current === songId) {
        setError('Unable to load lyrics')
      }
    } finally {
      if (currentSongIdRef.current === songId) {
        setLoading(false)
      }
    }
  }, [currentSong])

  // React to track change or panel open
  useEffect(() => {
    if (!isOpen || !currentSong) return

    const songId = currentSong.id
    currentSongIdRef.current = songId

    // Clear previous song lyrics immediately to prevent showing old lyrics
    setLyrics(null)
    setUserScrolled(false)

    void loadLyrics(songId)

    return () => {
      currentSongIdRef.current = null
    }
  }, [isOpen, currentSong, loadLyrics])

  // Smooth auto-scroll centering active line
  useEffect(() => {
    if (userScrolled || activeIndex < 0 || !activeLineRef.current || !containerRef.current) {
      return
    }

    const container = containerRef.current
    const activeElement = activeLineRef.current

    const targetScroll =
      activeElement.offsetTop - container.clientHeight / 2 + activeElement.clientHeight / 2

    container.scrollTo({
      top: Math.max(0, targetScroll),
      behavior: 'smooth',
    })
  }, [activeIndex, userScrolled])

  // Detect manual user scrolling to temporarily pause auto-scroll
  const handleUserScroll = useCallback(() => {
    setUserScrolled(true)

    if (userScrollTimeoutRef.current) {
      clearTimeout(userScrollTimeoutRef.current)
    }

    userScrollTimeoutRef.current = setTimeout(() => {
      setUserScrolled(false)
    }, 4500)
  }, [])

  const resumeAutoScroll = useCallback(() => {
    if (userScrollTimeoutRef.current) {
      clearTimeout(userScrollTimeoutRef.current)
    }
    setUserScrolled(false)

    if (activeLineRef.current && containerRef.current) {
      const container = containerRef.current
      const activeElement = activeLineRef.current
      const targetScroll =
        activeElement.offsetTop - container.clientHeight / 2 + activeElement.clientHeight / 2

      container.scrollTo({
        top: Math.max(0, targetScroll),
        behavior: 'smooth',
      })
    }
  }, [])

  // Tap-to-seek handler
  const handleLineClick = useCallback(
    (startMs: number) => {
      if (typeof startMs === 'number' && !isNaN(startMs)) {
        seek(startMs / 1000)
        setUserScrolled(false)
      }
    },
    [seek]
  )

  // Keyboard navigation (ESC to close)
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex flex-col justify-end lg:justify-center lg:items-center p-0 lg:p-6"
        onClick={onClose}
      >
        <motion.div
          initial={{ y: '100%', opacity: 0.9 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '100%', opacity: 0 }}
          transition={{ type: 'spring', damping: 28, stiffness: 240 }}
          className={`w-full lg:max-w-2xl h-[92vh] lg:h-[84vh] bg-[#121215]/95 border border-white/10 rounded-t-3xl lg:rounded-3xl shadow-2xl flex flex-col overflow-hidden relative backdrop-blur-2xl ${
            containerClassName || ''
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Subtle Ambient Color Glow */}
          <div
            className="absolute inset-0 pointer-events-none opacity-20 bg-gradient-to-b from-[var(--song-accent,#e11d48)] via-transparent to-transparent"
            aria-hidden="true"
          />

          {/* Header */}
          <div className="relative z-10 flex items-center justify-between p-4 sm:p-5 border-b border-white/10 bg-white/[0.02]">
            <div className="flex items-center gap-3 min-w-0">
              {currentSong && (
                <SongArtwork
                  images={currentSong.image}
                  alt={currentSong.name}
                  className="w-12 h-12 rounded-xl object-cover shadow-md flex-shrink-0"
                  size="150x150"
                  songId={currentSong.id}
                />
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-white truncate">
                    {currentSong?.name || 'Lyrics'}
                  </h2>
                  {lyrics?.synced && (
                    <span className="flex-shrink-0 text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-full bg-[var(--song-accent,#e11d48)]/20 text-[var(--song-accent-light,#ff446c)] border border-[var(--song-accent,#e11d48)]/30">
                      Synced
                    </span>
                  )}
                  {lyrics && !lyrics.synced && (
                    <span className="flex-shrink-0 text-[10px] font-medium tracking-wider uppercase px-2 py-0.5 rounded-full bg-white/10 text-white/60">
                      Unsynced
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-white/50 truncate">
                  {currentSong ? getArtistNames(currentSong) : 'HeartTune Player'}
                </p>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-2 sm:p-2.5 text-white/60 hover:text-white transition rounded-full hover:bg-white/10 active:scale-95"
              aria-label="Close lyrics"
            >
              <X size={22} />
            </button>
          </div>

          {/* Lyrics Container */}
          <div
            ref={containerRef}
            onWheel={handleUserScroll}
            onTouchMove={handleUserScroll}
            className="relative z-10 flex-1 overflow-y-auto px-6 sm:px-10 py-12 scrollbar-hide scroll-smooth"
          >
            {!currentSong ? (
              <div className="flex h-full items-center justify-center text-white/40 text-center">
                Play a song to view lyrics
              </div>
            ) : loading ? (
              <div className="flex h-full flex-col items-center justify-center text-white/60 gap-4">
                <Loader2 size={36} className="animate-spin text-[var(--song-accent,#e11d48)]" />
                <p className="text-sm font-medium tracking-wide">Finding lyrics...</p>
              </div>
            ) : error ? (
              <div className="flex h-full flex-col items-center justify-center text-center gap-3">
                <AlertCircle size={32} className="text-red-400" />
                <p className="text-white/80 font-medium">{error}</p>
                <button
                  onClick={() => loadLyrics(currentSong.id, true)}
                  className="mt-2 px-4 py-2 text-sm font-semibold rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
                >
                  Try again
                </button>
              </div>
            ) : isOffline && !lyrics ? (
              <div className="flex h-full flex-col items-center justify-center text-center gap-3">
                <WifiOff size={32} className="text-white/40" />
                <p className="text-white/70 font-medium">Lyrics unavailable offline</p>
                <p className="text-xs text-white/40 max-w-xs">
                  Lyrics for this song have not been cached yet.
                </p>
              </div>
            ) : lyrics?.synced && lyrics.lines.length > 0 ? (
              <div className="space-y-6 sm:space-y-8 py-[25vh]">
                {lyrics.lines.map((line, i) => {
                  const isActive = i === activeIndex
                  const isPast = i < activeIndex

                  return (
                    <p
                      key={line.id || i}
                      ref={isActive ? activeLineRef : null}
                      onClick={() => handleLineClick(line.startMs)}
                      role="button"
                      tabIndex={0}
                      className={`cursor-pointer select-none text-2xl sm:text-3xl lg:text-4xl font-bold leading-relaxed tracking-tight transition-all duration-300 text-left outline-none ${
                        isActive
                          ? 'text-white scale-[1.03] origin-left drop-shadow-[0_4px_16px_rgba(255,255,255,0.2)]'
                          : isPast
                          ? 'text-white/25 hover:text-white/50'
                          : 'text-white/45 hover:text-white/75'
                      }`}
                    >
                      {line.text || '♪'}
                    </p>
                  )
                })}
              </div>
            ) : lyrics?.plainLyrics ? (
              <div className="space-y-6 py-6 max-w-xl mx-auto">
                {lyrics.plainLyrics.split(/\n\s*\n/).map((paragraph, i) => (
                  <p
                    key={i}
                    className="text-lg sm:text-xl leading-relaxed text-white/80 font-medium text-left select-text"
                  >
                    {paragraph.split('\n').map((line, j) => (
                      <span key={j} className="block py-0.5">
                        {line}
                      </span>
                    ))}
                  </p>
                ))}
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center text-center gap-3">
                <Mic2 size={32} className="text-white/30" />
                <p className="text-white/70 font-medium">Lyrics unavailable</p>
                <button
                  onClick={() => loadLyrics(currentSong.id, true)}
                  className="mt-2 px-4 py-2 text-sm font-semibold rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
                >
                  Try again
                </button>
              </div>
            )}
          </div>

          {/* Floating "Jump to current line" button when user scrolls manually */}
          <AnimatePresence>
            {userScrolled && lyrics?.synced && activeIndex >= 0 && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 15 }}
                className="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 pointer-events-auto"
              >
                <button
                  onClick={resumeAutoScroll}
                  className="flex items-center gap-2 px-4 py-2 rounded-full bg-white/20 hover:bg-white/30 backdrop-blur-md text-white text-xs sm:text-sm font-semibold shadow-xl border border-white/20 transition active:scale-95"
                >
                  <RotateCcw size={14} className="animate-spin-once" />
                  <span>Sync to current lyric</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}
