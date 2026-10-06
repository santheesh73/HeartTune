import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Mic2, Loader2, RotateCcw, AlertCircle, WifiOff, Image as ImageIcon } from 'lucide-react'
import { usePlayer, usePlayerProgress } from '../context/PlayerContext'
import {
  lyricsService,
  lyricsTranslationService,
  getLyricsModePreference,
  setLyricsModePreference,
  subscribeLyricsModePreference,
  type NormalizedLyrics,
  type LyricsLanguageMode,
  findActiveLyricIndex,
} from '../services/lyrics'

interface LyricsPanelProps {
  isOpen?: boolean
  onClose?: () => void
  className?: string
  containerClassName?: string
}

export default function LyricsPanel({
  isOpen = true,
  onClose,
  className = '',
  containerClassName,
}: LyricsPanelProps) {
  const { currentSong, seek } = usePlayer()
  const { progress } = usePlayerProgress()

  const [lyrics, setLyrics] = useState<NormalizedLyrics | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isOffline, setIsOffline] = useState(false)
  const [userScrolled, setUserScrolled] = useState(false)

  // Language Mode: 'original' | 'tamil' | 'tanglish'
  const [mode, setMode] = useState<LyricsLanguageMode>(() => getLyricsModePreference())
  const [translatingMode, setTranslatingMode] = useState<LyricsLanguageMode | null>(null)
  const [translationError, setTranslationError] = useState<string | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const activeLineRef = useRef<HTMLParagraphElement>(null)
  const userScrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const translationAbortRef = useRef<AbortController | null>(null)

  // Track the ID of the song currently displayed to eliminate race conditions
  const currentSongIdRef = useRef<string | null>(null)

  // Sync preference changes from other components/tabs
  useEffect(() => {
    return subscribeLyricsModePreference((newMode) => {
      setMode(newMode)
    })
  }, [])

  // Derived active lines based on selected language mode
  const displayedLines = useMemo(() => {
    if (!lyrics) return []
    if (mode === 'tamil' && lyrics.tamil?.status === 'available' && lyrics.tamil.lines.length > 0) {
      return lyrics.tamil.lines
    }
    if (mode === 'tanglish' && lyrics.tanglish?.status === 'available' && lyrics.tanglish.lines.length > 0) {
      return lyrics.tanglish.lines
    }
    return lyrics.lines
  }, [lyrics, mode])

  // Derived active plain lyrics
  const displayedPlainLyrics = useMemo(() => {
    if (!lyrics) return undefined
    if (mode === 'tamil' && lyrics.tamil?.plainLyrics) {
      return lyrics.tamil.plainLyrics
    }
    if (mode === 'tanglish' && lyrics.tanglish?.plainLyrics) {
      return lyrics.tanglish.plainLyrics
    }
    return lyrics.plainLyrics
  }, [lyrics, mode])

  // Determine current active lyric line using binary search
  // Identical timestamps across Original, Tamil, and Tanglish guarantee 100% sync
  const activeIndex = useMemo(() => {
    if (!lyrics?.synced || !displayedLines.length) return -1
    return findActiveLyricIndex(displayedLines, progress * 1000)
  }, [lyrics, displayedLines, progress])

  // Helper to resolve translation for a mode lazily
  const resolveTranslationForMode = useCallback(
    async (
      targetLyrics: NormalizedLyrics,
      targetMode: 'tamil' | 'tanglish',
      songId: string
    ) => {
      if (translationAbortRef.current) {
        translationAbortRef.current.abort()
      }
      const controller = new AbortController()
      translationAbortRef.current = controller

      setTranslatingMode(targetMode)
      setTranslationError(null)

      try {
        const variant = await lyricsTranslationService.getOrTranslateLyrics(
          targetLyrics,
          targetMode,
          controller.signal
        )

        // Race-condition guard: check that current song hasn't changed
        if (currentSongIdRef.current === songId) {
          if (variant.status === 'available') {
            setLyrics((prev) => {
              if (!prev || prev.trackId !== songId) return prev
              return {
                ...prev,
                [targetMode]: variant,
              }
            })
          } else if (variant.error) {
            setTranslationError(variant.error)
          }
        }
      } catch {
        if (currentSongIdRef.current === songId) {
          setTranslationError(
            targetMode === 'tamil' ? 'Tamil lyrics unavailable' : 'Tanglish lyrics unavailable'
          )
        }
      } finally {
        if (currentSongIdRef.current === songId) {
          setTranslatingMode(null)
        }
      }
    },
    []
  )

  // Fetch or retrieve lyrics from cache
  const loadLyrics = useCallback(
    async (songId: string, force = false) => {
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
          } else {
            // Check user language preference: if preferred mode is tamil or tanglish, lazy load it!
            const preferredMode = getLyricsModePreference()
            if (preferredMode === 'tamil' || preferredMode === 'tanglish') {
              void resolveTranslationForMode(data, preferredMode, songId)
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
    },
    [currentSong, resolveTranslationForMode]
  )

  // Handle switching language mode
  const handleSelectMode = useCallback(
    (newMode: LyricsLanguageMode) => {
      setTranslationError(null)
      setMode(newMode)
      setLyricsModePreference(newMode)

      if (newMode === 'original' || !lyrics || !currentSong) {
        return
      }

      // Check if variant already resolved
      if (newMode === 'tamil' && lyrics.tamil?.status === 'available') {
        return
      }
      if (newMode === 'tanglish' && lyrics.tanglish?.status === 'available') {
        return
      }

      // Otherwise, lazily fetch translation
      void resolveTranslationForMode(lyrics, newMode, currentSong.id)
    },
    [lyrics, currentSong, resolveTranslationForMode]
  )

  // React to track change or panel open
  useEffect(() => {
    if (!isOpen || !currentSong) return

    const songId = currentSong.id
    currentSongIdRef.current = songId

    // Clear previous song lyrics immediately to prevent showing old lyrics
    setLyrics(null)
    setUserScrolled(false)
    setTranslationError(null)
    setTranslatingMode(null)

    void loadLyrics(songId)

    return () => {
      currentSongIdRef.current = null
      if (translationAbortRef.current) {
        translationAbortRef.current.abort()
      }
    }
  }, [isOpen, currentSong, loadLyrics])

  // Smooth auto-scroll centering active line in viewport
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
  }, [activeIndex, userScrolled, mode])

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

  // Tap-to-seek handler directly driving player seek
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
      if (e.key === 'Escape' && onClose) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.28, ease: 'easeOut' }}
      className={`player-fullscreen-lyrics-embedded flex-1 min-h-0 w-full flex flex-col relative select-none overflow-hidden ${
        containerClassName || className
      }`}
    >
      {/* Top Embedded Control Header */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 pb-3 px-2 sm:px-4 border-b border-white/10 flex-shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-xs uppercase font-extrabold tracking-wider text-white/50">
            Lyrics
          </span>
          {lyrics?.synced && (
            <span className="flex-shrink-0 text-[10px] font-bold tracking-wider uppercase px-2.5 py-0.5 rounded-full bg-[var(--song-accent,#e11d48)]/25 text-[var(--song-accent-light,#ff446c)] border border-[var(--song-accent,#e11d48)]/40 shadow-sm">
              Synced
            </span>
          )}
          {lyrics && !lyrics.synced && (
            <span className="flex-shrink-0 text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-full bg-white/10 text-white/60">
              Unsynced
            </span>
          )}
        </div>

        {/* Compact Hearttune-Native Lyrics Selector: [ Original ] [ தமிழ் ] [ Tanglish ] */}
        <div className="flex items-center gap-2 flex-wrap">
          <div
            className="flex items-center p-0.5 rounded-full bg-white/10 border border-white/10 backdrop-blur-sm shadow-inner"
            role="tablist"
            aria-label="Lyrics language selector"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'original'}
              aria-label="Original lyrics"
              onClick={() => handleSelectMode('original')}
              className={`px-3 py-1 rounded-full text-xs font-bold transition-all duration-200 outline-none ${
                mode === 'original'
                  ? 'bg-[var(--song-accent,#e11d48)] text-white shadow-md'
                  : 'text-white/70 hover:text-white hover:bg-white/10'
              }`}
            >
              Original
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'tamil'}
              aria-label="Tamil lyrics"
              onClick={() => handleSelectMode('tamil')}
              className={`px-3 py-1 rounded-full text-xs font-bold transition-all duration-200 outline-none ${
                mode === 'tamil'
                  ? 'bg-[var(--song-accent,#e11d48)] text-white shadow-md'
                  : 'text-white/70 hover:text-white hover:bg-white/10'
              }`}
            >
              தமிழ்
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'tanglish'}
              aria-label="Tanglish lyrics"
              onClick={() => handleSelectMode('tanglish')}
              className={`px-3 py-1 rounded-full text-xs font-bold transition-all duration-200 outline-none ${
                mode === 'tanglish'
                  ? 'bg-[var(--song-accent,#e11d48)] text-white shadow-md'
                  : 'text-white/70 hover:text-white hover:bg-white/10'
              }`}
            >
              Tanglish
            </button>
          </div>

          {/* Subtle status indicator during lazy translation */}
          {translatingMode && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 text-white/80 text-[11px] font-semibold border border-white/10 animate-pulse">
              <Loader2 size={12} className="animate-spin text-[var(--song-accent,#e11d48)]" />
              <span>{translatingMode === 'tamil' ? 'தமிழ் • Translating…' : 'Tanglish • Translating…'}</span>
            </div>
          )}

          {/* Subtle failure & retry banner */}
          {translationError && (
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 text-[11px] font-semibold border border-amber-500/30">
              <span>{translationError}</span>
              <button
                type="button"
                onClick={() => handleSelectMode(mode)}
                className="underline font-bold hover:text-white ml-0.5"
              >
                Retry
              </button>
            </div>
          )}
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-white/10 hover:bg-white/20 text-white/90 hover:text-white transition active:scale-95 border border-white/10"
            title="Switch back to album artwork card"
          >
            <ImageIcon size={13} />
            <span>Show Artwork</span>
          </button>
        )}
      </div>

      {/* Embedded Scrolling Lyrics Stream */}
      <div
        ref={containerRef}
        onWheel={handleUserScroll}
        onTouchMove={handleUserScroll}
        className="relative z-10 flex-1 min-h-0 overflow-y-auto px-4 sm:px-10 py-6 scrollbar-hide scroll-smooth"
      >
        {!currentSong ? (
          <div className="flex h-full items-center justify-center text-white/40 text-center text-sm font-medium">
            Play a song to view lyrics
          </div>
        ) : loading ? (
          <div className="flex h-full flex-col items-center justify-center text-white/60 gap-4">
            <Loader2 size={36} className="animate-spin text-[var(--song-accent,#e11d48)]" />
            <p className="text-sm font-semibold tracking-wide">Finding lyrics...</p>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center text-center gap-3">
            <AlertCircle size={32} className="text-red-400" />
            <p className="text-white/80 font-medium text-sm">{error}</p>
            <button
              onClick={() => loadLyrics(currentSong.id, true)}
              className="mt-2 px-4 py-2 text-xs font-bold uppercase tracking-wider rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
            >
              Try again
            </button>
          </div>
        ) : isOffline && !lyrics ? (
          <div className="flex h-full flex-col items-center justify-center text-center gap-3">
            <WifiOff size={32} className="text-white/40" />
            <p className="text-white/75 font-medium">Lyrics unavailable offline</p>
            <p className="text-xs text-white/40 max-w-xs">
              Lyrics for this song have not been cached yet.
            </p>
          </div>
        ) : displayedLines.length > 0 ? (
          <div className="space-y-6 sm:space-y-8 py-[25vh]">
            {displayedLines.map((line, i) => {
              const isActive = i === activeIndex
              const isPast = i < activeIndex

              return (
                <p
                  key={line.id || i}
                  ref={isActive ? activeLineRef : null}
                  onClick={() => handleLineClick(line.startMs)}
                  role="button"
                  tabIndex={0}
                  className={`cursor-pointer select-none text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-extrabold leading-relaxed tracking-tight transition-all duration-300 text-left outline-none ${
                    isActive
                      ? 'text-white scale-[1.04] origin-left drop-shadow-[0_4px_24px_rgba(255,255,255,0.35)] font-black'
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
        ) : displayedPlainLyrics ? (
          <div className="space-y-6 py-6 max-w-xl mx-auto">
            {displayedPlainLyrics.split(/\n\s*\n/).map((paragraph, i) => (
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
              className="mt-2 px-4 py-2 text-xs font-bold uppercase tracking-wider rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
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
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 pointer-events-auto"
          >
            <button
              onClick={resumeAutoScroll}
              className="flex items-center gap-2 px-4 py-2 rounded-full bg-white/20 hover:bg-white/30 backdrop-blur-md text-white text-xs sm:text-sm font-semibold shadow-xl border border-white/20 transition active:scale-95"
            >
              <RotateCcw size={14} />
              <span>Sync to current lyric</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
