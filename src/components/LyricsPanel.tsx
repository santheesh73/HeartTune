import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { RotateCcw, Loader2, AlertCircle, WifiOff, Mic2, ChevronDown, Check } from 'lucide-react'
import { usePlayer, usePlayerProgress } from '../context/PlayerContext'
import {
  lyricsService,
  lyricsTranslationService,
  getLyricsModePreference,
  setLyricsModePreference,
  subscribeLyricsModePreference,
  type NormalizedLyrics,
  type LyricsLanguageMode,
  type NormalizedLyricLine,
  findActiveLyricIndex,
} from '../services/lyrics'

interface LyricsPanelProps {
  isOpen?: boolean
  onClose?: () => void
  className?: string
  containerClassName?: string
}

/**
 * Isolated progress tracker to prevent high-frequency re-renders of the lyrics DOM.
 * Only notifies parent when active line index actually changes.
 */
function ActiveIndexTracker({
  lines,
  synced,
  onIndexChange,
}: {
  lines: NormalizedLyricLine[]
  synced: boolean
  onIndexChange: (idx: number) => void
}) {
  const { progress } = usePlayerProgress()
  const lastIndexRef = useRef(-1)

  useEffect(() => {
    if (!synced || !lines.length) {
      if (lastIndexRef.current !== -1) {
        lastIndexRef.current = -1
        onIndexChange(-1)
      }
      return
    }

    const newIndex = findActiveLyricIndex(lines, progress * 1000)
    if (newIndex !== lastIndexRef.current) {
      lastIndexRef.current = newIndex
      onIndexChange(newIndex)
    }
  }, [progress, lines, synced, onIndexChange])

  return null
}

export default function LyricsPanel({
  isOpen = true,
  onClose,
  className = '',
  containerClassName,
}: LyricsPanelProps) {
  const { currentSong, seek } = usePlayer()

  const [lyrics, setLyrics] = useState<NormalizedLyrics | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isOffline, setIsOffline] = useState(false)
  const [userScrolled, setUserScrolled] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)

  // Language Mode: 'original' | 'tamil' | 'tanglish'
  const [mode, setMode] = useState<LyricsLanguageMode>(() => getLyricsModePreference())
  const [translatingMode, setTranslatingMode] = useState<LyricsLanguageMode | null>(null)
  const [translationError, setTranslationError] = useState<string | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const activeLineRef = useRef<HTMLParagraphElement>(null)
  const userScrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const translationAbortRef = useRef<AbortController | null>(null)
  const currentSongIdRef = useRef<string | null>(null)

  const [isLangDropdownOpen, setIsLangDropdownOpen] = useState(false)
  const langDropdownRef = useRef<HTMLDivElement>(null)

  // Sync preference changes from other components/tabs
  useEffect(() => {
    return subscribeLyricsModePreference((newMode) => {
      setMode(newMode)
    })
  }, [])

  // Close dropdown on click outside or Escape
  useEffect(() => {
    if (!isLangDropdownOpen) return

    const handleClickOutside = (e: MouseEvent) => {
      if (langDropdownRef.current && !langDropdownRef.current.contains(e.target as Node)) {
        setIsLangDropdownOpen(false)
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsLangDropdownOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isLangDropdownOpen])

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

  const handleActiveIndexChange = useCallback((newIdx: number) => {
    setActiveIndex(newIdx)
  }, [])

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

        if (currentSongIdRef.current === songId) {
          setLyrics(data)
          if (!data) {
            if (typeof navigator !== 'undefined' && !navigator.onLine) {
              setIsOffline(true)
            }
          } else {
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

      if (newMode === 'tamil' && lyrics.tamil?.status === 'available') {
        return
      }
      if (newMode === 'tanglish' && lyrics.tanglish?.status === 'available') {
        return
      }

      void resolveTranslationForMode(lyrics, newMode, currentSong.id)
    },
    [lyrics, currentSong, resolveTranslationForMode]
  )

  // React to track change or panel open
  useEffect(() => {
    if (!isOpen || !currentSong) return

    const songId = currentSong.id
    currentSongIdRef.current = songId

    setLyrics(null)
    setActiveIndex(-1)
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

  // Smooth auto-scroll keeping the active line in focal zone (40–55% of viewport height)
  useEffect(() => {
    if (userScrolled || activeIndex < 0 || !activeLineRef.current || !containerRef.current) {
      return
    }

    const container = containerRef.current
    const activeElement = activeLineRef.current

    // Position active line around 44% of container height
    const targetScroll =
      activeElement.offsetTop - (container.clientHeight * 0.44) + (activeElement.clientHeight / 2)

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    container.scrollTo({
      top: Math.max(0, targetScroll),
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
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
    }, 5000)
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
        activeElement.offsetTop - (container.clientHeight * 0.44) + (activeElement.clientHeight / 2)

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches

      container.scrollTo({
        top: Math.max(0, targetScroll),
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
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

  const isTamil = mode === 'tamil'

  return (
    <div
      className={`player-fullscreen-lyrics-embedded flex-1 min-h-0 w-full flex flex-col relative select-none overflow-hidden ${
        containerClassName || className
      }`}
    >
      <ActiveIndexTracker
        lines={displayedLines}
        synced={Boolean(lyrics?.synced)}
        onIndexChange={handleActiveIndexChange}
      />

      {/* Quiet Top Sub-Header: Language Pills & Subtle Synced Indicator */}
      <div className="relative z-20 flex items-center justify-between gap-3 px-4 sm:px-6 py-2 border-b border-white/[0.06] flex-shrink-0 w-full max-w-[820px] mx-auto">
        {/* Subtle Sync Indicator */}
        <div className="flex items-center gap-2 min-w-0">
          {lyrics?.synced ? (
            <div className="flex items-center gap-1.5 text-white/50 text-[11px] font-medium tracking-wide">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--song-accent,#ff2d55)] animate-pulse" />
              <span>Synced</span>
            </div>
          ) : lyrics ? (
            <div className="flex items-center gap-1.5 text-white/35 text-[11px] font-medium tracking-wide">
              <span className="w-1.5 h-1.5 rounded-full bg-white/30" />
              <span>Unsynced</span>
            </div>
          ) : null}
        </div>

        {/* Dropdown for selecting language: [ Current Language ▼ ] */}
        <div className="flex items-center gap-2">
          <div ref={langDropdownRef} className="relative">
            <button
              type="button"
              id="lyrics-lang-dropdown-trigger"
              aria-haspopup="listbox"
              aria-expanded={isLangDropdownOpen}
              aria-label="Select lyrics language"
              onClick={() => setIsLangDropdownOpen((prev) => !prev)}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all duration-200 select-none border outline-none cursor-pointer backdrop-blur-xl ${
                isLangDropdownOpen
                  ? 'bg-[var(--song-accent-soft,rgba(255,45,85,0.18))] border-[var(--song-accent,#ff2d55)] text-white shadow-[0_0_16px_var(--song-accent-glow,rgba(255,45,85,0.35))] ring-1 ring-[var(--song-accent,#ff2d55)]/50'
                  : 'bg-white/[0.08] hover:bg-white/[0.14] active:bg-white/[0.18] border-white/10 hover:border-white/20 text-white/90 hover:text-white shadow-sm'
              }`}
            >
              <span>
                {mode === 'original' ? 'Original' : mode === 'tamil' ? 'தமிழ்' : 'Tanglish'}
              </span>
              <ChevronDown
                size={13}
                className={`transition-transform duration-250 ease-out ${
                  isLangDropdownOpen ? 'rotate-180 text-[var(--song-accent-light,var(--song-accent,#ff2d55))]' : 'text-white/60'
                }`}
              />
            </button>

            {/* Dropdown Menu */}
            <AnimatePresence>
              {isLangDropdownOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.95 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute right-0 top-full mt-2.5 w-52 min-w-[200px] p-1.5 rounded-2xl bg-[#0f0f13]/95 border border-white/15 backdrop-blur-2xl shadow-[0_20px_48px_rgba(0,0,0,0.85),0_0_24px_var(--song-accent-glow,rgba(255,45,85,0.2))] z-50 flex flex-col gap-1 origin-top-right focus:outline-none"
                  role="tablist"
                  aria-label="Lyrics language selector"
                >
                  <div className="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-white/40 border-b border-white/[0.06] mb-0.5">
                    Lyrics Language
                  </div>

                  {/* Option 1: Original */}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'original'}
                    aria-label="Original lyrics"
                    onClick={() => {
                      handleSelectMode('original')
                      setIsLangDropdownOpen(false)
                    }}
                    className={`group flex items-center justify-between w-full px-3 py-2 rounded-xl text-left transition-all duration-150 outline-none cursor-pointer ${
                      mode === 'original'
                        ? 'bg-[var(--song-accent-soft,rgba(255,45,85,0.16))] border border-[var(--song-accent,rgba(255,45,85,0.4))] text-white shadow-[0_0_12px_var(--song-accent-glow,rgba(255,45,85,0.15))]'
                        : 'hover:bg-white/[0.08] border border-transparent text-white/80 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-1.5 h-1.5 rounded-full shrink-0 transition-all ${
                          mode === 'original'
                            ? 'bg-[var(--song-accent,#ff2d55)] shadow-[0_0_6px_var(--song-accent-glow,#ff2d55)] scale-110'
                            : 'bg-white/20 group-hover:bg-white/40'
                        }`}
                      />
                      <div className="flex flex-col min-w-0">
                        <span
                          className={`text-xs leading-tight font-medium truncate ${
                            mode === 'original' ? 'text-white font-bold' : 'text-white/90'
                          }`}
                        >
                          Original
                        </span>
                        <span
                          className={`text-[10px] leading-tight truncate mt-0.5 ${
                            mode === 'original'
                              ? 'text-[var(--song-accent-light,var(--song-accent,#ff446c))] font-medium'
                              : 'text-white/40 group-hover:text-white/60'
                          }`}
                        >
                          Official lyrics
                        </span>
                      </div>
                    </div>
                    {mode === 'original' && (
                      <div className="w-5 h-5 rounded-full bg-[var(--song-accent,#ff2d55)] flex items-center justify-center shrink-0 ml-2 shadow-[0_0_8px_var(--song-accent-glow,rgba(255,45,85,0.4))]">
                        <Check size={12} className="text-white stroke-[2.5]" />
                      </div>
                    )}
                  </button>

                  {/* Option 2: Tamil */}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'tamil'}
                    aria-label="Tamil lyrics"
                    onClick={() => {
                      handleSelectMode('tamil')
                      setIsLangDropdownOpen(false)
                    }}
                    className={`group flex items-center justify-between w-full px-3 py-2 rounded-xl text-left transition-all duration-150 outline-none cursor-pointer ${
                      mode === 'tamil'
                        ? 'bg-[var(--song-accent-soft,rgba(255,45,85,0.16))] border border-[var(--song-accent,rgba(255,45,85,0.4))] text-white shadow-[0_0_12px_var(--song-accent-glow,rgba(255,45,85,0.15))]'
                        : 'hover:bg-white/[0.08] border border-transparent text-white/80 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-1.5 h-1.5 rounded-full shrink-0 transition-all ${
                          mode === 'tamil'
                            ? 'bg-[var(--song-accent,#ff2d55)] shadow-[0_0_6px_var(--song-accent-glow,#ff2d55)] scale-110'
                            : 'bg-white/20 group-hover:bg-white/40'
                        }`}
                      />
                      <div className="flex flex-col min-w-0">
                        <span
                          className={`text-xs leading-tight font-medium truncate ${
                            mode === 'tamil' ? 'text-white font-bold' : 'text-white/90'
                          }`}
                        >
                          தமிழ்
                        </span>
                        <span
                          className={`text-[10px] leading-tight truncate mt-0.5 ${
                            mode === 'tamil'
                              ? 'text-[var(--song-accent-light,var(--song-accent,#ff446c))] font-medium'
                              : 'text-white/40 group-hover:text-white/60'
                          }`}
                        >
                          Tamil script
                        </span>
                      </div>
                    </div>
                    {mode === 'tamil' && (
                      <div className="w-5 h-5 rounded-full bg-[var(--song-accent,#ff2d55)] flex items-center justify-center shrink-0 ml-2 shadow-[0_0_8px_var(--song-accent-glow,rgba(255,45,85,0.4))]">
                        <Check size={12} className="text-white stroke-[2.5]" />
                      </div>
                    )}
                  </button>

                  {/* Option 3: Tanglish */}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'tanglish'}
                    aria-label="Tanglish lyrics"
                    onClick={() => {
                      handleSelectMode('tanglish')
                      setIsLangDropdownOpen(false)
                    }}
                    className={`group flex items-center justify-between w-full px-3 py-2 rounded-xl text-left transition-all duration-150 outline-none cursor-pointer ${
                      mode === 'tanglish'
                        ? 'bg-[var(--song-accent-soft,rgba(255,45,85,0.16))] border border-[var(--song-accent,rgba(255,45,85,0.4))] text-white shadow-[0_0_12px_var(--song-accent-glow,rgba(255,45,85,0.15))]'
                        : 'hover:bg-white/[0.08] border border-transparent text-white/80 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-1.5 h-1.5 rounded-full shrink-0 transition-all ${
                          mode === 'tanglish'
                            ? 'bg-[var(--song-accent,#ff2d55)] shadow-[0_0_6px_var(--song-accent-glow,#ff2d55)] scale-110'
                            : 'bg-white/20 group-hover:bg-white/40'
                        }`}
                      />
                      <div className="flex flex-col min-w-0">
                        <span
                          className={`text-xs leading-tight font-medium truncate ${
                            mode === 'tanglish' ? 'text-white font-bold' : 'text-white/90'
                          }`}
                        >
                          Tanglish
                        </span>
                        <span
                          className={`text-[10px] leading-tight truncate mt-0.5 ${
                            mode === 'tanglish'
                              ? 'text-[var(--song-accent-light,var(--song-accent,#ff446c))] font-medium'
                              : 'text-white/40 group-hover:text-white/60'
                          }`}
                        >
                          English phonetics
                        </span>
                      </div>
                    </div>
                    {mode === 'tanglish' && (
                      <div className="w-5 h-5 rounded-full bg-[var(--song-accent,#ff2d55)] flex items-center justify-center shrink-0 ml-2 shadow-[0_0_8px_var(--song-accent-glow,rgba(255,45,85,0.4))]">
                        <Check size={12} className="text-white stroke-[2.5]" />
                      </div>
                    )}
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Subtle status indicator during lazy translation */}
          {translatingMode && (
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 text-white/70 text-[11px] font-medium border border-white/10 animate-pulse">
              <Loader2 size={11} className="animate-spin text-[var(--song-accent-light,#ff446c)]" />
              <span>{translatingMode === 'tamil' ? 'தமிழ் • Translating…' : 'Tanglish • Translating…'}</span>
            </div>
          )}

          {/* Subtle failure & retry banner */}
          {translationError && (
            <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 text-[11px] font-medium border border-amber-500/30">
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
      </div>

      {/* Focused Centered Lyrics Viewport with Top & Bottom Fade Mask */}
      <div
        ref={containerRef}
        onWheel={handleUserScroll}
        onTouchMove={handleUserScroll}
        className="lyrics-viewport-container relative z-10 px-4 sm:px-8 py-6 scroll-smooth"
      >
        {!currentSong ? (
          <div className="flex h-full items-center justify-center text-white/40 text-center text-sm font-medium">
            Play a song to view lyrics
          </div>
        ) : loading ? (
          <div className="flex h-full flex-col items-center justify-center text-white/60 gap-4">
            <Loader2 size={32} className="animate-spin text-[var(--song-accent,#ff2d55)]" />
            <p className="text-sm font-medium tracking-wide">Finding lyrics...</p>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center text-center gap-3">
            <AlertCircle size={30} className="text-red-400" />
            <p className="text-white/80 font-medium text-sm">{error}</p>
            <button
              onClick={() => loadLyrics(currentSong.id, true)}
              className="mt-2 px-4 py-1.5 text-xs font-semibold uppercase tracking-wider rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
            >
              Try again
            </button>
          </div>
        ) : isOffline && !lyrics ? (
          <div className="flex h-full flex-col items-center justify-center text-center gap-3">
            <WifiOff size={30} className="text-white/40" />
            <p className="text-white/75 font-medium">Lyrics unavailable offline</p>
            <p className="text-xs text-white/40 max-w-xs">
              Lyrics for this song have not been cached yet.
            </p>
          </div>
        ) : displayedLines.length > 0 ? (
          <div className={`space-y-6 sm:space-y-8 py-[28vh] ${isTamil ? 'lyrics-lang-tamil' : 'lyrics-lang-latin'}`}>
            {displayedLines.map((line, i) => {
              const isActive = i === activeIndex
              const dist = activeIndex >= 0 ? Math.abs(i - activeIndex) : 999
              const isNearby = dist <= 2

              return (
                <p
                  key={line.id || i}
                  ref={isActive ? activeLineRef : null}
                  onClick={() => handleLineClick(line.startMs)}
                  role="button"
                  tabIndex={0}
                  className={`cursor-pointer select-none tracking-tight transition-all duration-300 text-left outline-none ${
                    isActive
                      ? 'lyrics-line-active text-white text-[28px] sm:text-[34px] md:text-[38px] font-bold scale-[1.025] origin-left drop-shadow-[0_2px_14px_var(--song-accent-glow,rgba(255,255,255,0.22))]'
                      : isNearby
                      ? 'text-white/60 hover:text-white/85 text-[22px] sm:text-[26px] md:text-[28px] font-semibold'
                      : 'text-white/30 hover:text-white/60 text-[20px] sm:text-[24px] md:text-[26px] font-medium'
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
                className={`text-lg sm:text-xl leading-relaxed text-white/80 font-medium text-left select-text ${
                  isTamil ? 'lyrics-lang-tamil' : 'lyrics-lang-latin'
                }`}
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
            <Mic2 size={30} className="text-white/30" />
            <p className="text-white/70 font-medium">Lyrics unavailable</p>
            <button
              onClick={() => loadLyrics(currentSong.id, true)}
              className="mt-2 px-4 py-1.5 text-xs font-semibold uppercase tracking-wider rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
            >
              Try again
            </button>
          </div>
        )}
      </div>

      {/* Floating subtle "Jump to current" button when manually scrolled */}
      <AnimatePresence>
        {userScrolled && lyrics?.synced && activeIndex >= 0 && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.95 }}
            transition={{ duration: 0.2 }}
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 pointer-events-auto"
          >
            <button
              onClick={resumeAutoScroll}
              className="flex items-center gap-2 px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 backdrop-blur-xl text-white text-xs sm:text-sm font-semibold shadow-2xl border border-white/20 transition-all"
            >
              <RotateCcw size={13} />
              <span>Jump to current</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
