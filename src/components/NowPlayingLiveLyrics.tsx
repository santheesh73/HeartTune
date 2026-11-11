import { useState, useEffect, useMemo, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Music, Mic2 } from 'lucide-react'
import type { Song } from '../types'
import { usePlayerProgress } from '../context/PlayerContext'
import {
  lyricsService,
  lyricsTranslationService,
  findActiveLyricIndex,
  getLyricsModePreference,
  subscribeLyricsModePreference,
  getKaraokeModePreference,
  subscribeKaraokeModePreference,
  type KaraokeMode,
  type NormalizedLyrics,
  type LyricsLanguageMode,
} from '../services/lyrics'
import KaraokeWordLine from './KaraokeWordLine'

interface NowPlayingLiveLyricsProps {
  song: Song | null
  isPlaying: boolean
  onOpenLyrics?: () => void
  className?: string
}

/**
 * NowPlayingLiveLyrics displays the currently playing synchronized lyric line
 * directly on the Now Playing expanded player screen.
 * 
 * - Frame-accurate line sync with playback progress.
 * - Displays glowing animated music symbol (icon + note glyph) when music is playing.
 * - Supports instrumental intro/break detection (♪ ♫ ♪).
 * - Adapts to user's lyrics language preference (original, Tamil, Tanglish).
 * - Interactive tap/click opens the full interactive lyrics panel.
 */
export default function NowPlayingLiveLyrics({
  song,
  isPlaying,
  onOpenLyrics,
  className = '',
}: NowPlayingLiveLyricsProps) {
  const { progress } = usePlayerProgress()
  const [lyrics, setLyrics] = useState<NormalizedLyrics | null>(null)
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState<LyricsLanguageMode>(() => getLyricsModePreference())
  const [karaokeMode, setKaraokeMode] = useState<KaraokeMode>(() => getKaraokeModePreference())
  const activeSongIdRef = useRef<string | null>(null)

  // Sync lyrics language mode across components
  useEffect(() => {
    return subscribeLyricsModePreference((newMode) => {
      setMode(newMode)
    })
  }, [])

  // Sync karaoke mode across components
  useEffect(() => {
    return subscribeKaraokeModePreference((newKaraokeMode) => {
      setKaraokeMode(newKaraokeMode)
    })
  }, [])

  // Load lyrics when the active song changes
  useEffect(() => {
    if (!song?.id) {
      setLyrics(null)
      return
    }

    const songId = song.id
    activeSongIdRef.current = songId
    let isCancelled = false

    setLoading(true)

    lyricsService
      .getLyricsForSong(song)
      .then((data) => {
        if (!isCancelled && activeSongIdRef.current === songId) {
          setLyrics(data)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (!isCancelled && activeSongIdRef.current === songId) {
          console.warn('[NowPlayingLiveLyrics] Could not retrieve lyrics:', err)
          setLyrics(null)
          setLoading(false)
        }
      })

    return () => {
      isCancelled = true
    }
  }, [song])

  // Resolve background translation if user has selected Tamil or Tanglish
  useEffect(() => {
    if (!lyrics || !song?.id || (mode !== 'tamil' && mode !== 'tanglish')) return

    const targetMode = mode
    if (lyrics[targetMode]?.lines?.length) return

    let cancelled = false
    lyricsTranslationService
      .getOrTranslateLyrics(lyrics, targetMode)
      .then((variant) => {
        if (!cancelled && variant.status === 'available' && activeSongIdRef.current === song.id) {
          setLyrics((prev) => {
            if (!prev || prev.trackId !== song.id) return prev
            return {
              ...prev,
              [targetMode]: variant,
            }
          })
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [lyrics, mode, song])

  // Derive lines according to current mode
  const activeLines = useMemo(() => {
    if (!lyrics) return []
    if (mode === 'tamil' && lyrics.tamil?.lines?.length) {
      return lyrics.tamil.lines
    }
    if (mode === 'tanglish' && lyrics.tanglish?.lines?.length) {
      return lyrics.tanglish.lines
    }
    return lyrics.lines || []
  }, [lyrics, mode])

  // Compute active lyric index based on current playback progress
  const activeIndex = useMemo(() => {
    if (!activeLines.length) return -1
    return findActiveLyricIndex(activeLines, progress * 1000)
  }, [activeLines, progress])

  // Compute current display text
  const currentDisplayText = useMemo(() => {
    if (loading && !lyrics) {
      return '♪ Loading lyrics...'
    }

    if (activeLines.length > 0) {
      if (activeIndex >= 0) {
        const line = activeLines[activeIndex]
        const clean = line?.text?.trim()
        if (clean) return clean
        return '♪ ♫ ♪'
      }
      // Before first line (musical intro)
      return '♪ Instrumental Intro ♪'
    }

    // Fallback for plain unsynced lyrics
    if (lyrics?.plainLyrics) {
      const firstLine = lyrics.plainLyrics
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 0)
      if (firstLine) return firstLine
    }

    // Default instrumental fallback
    return '♪ Instrumental ♪'
  }, [loading, lyrics, activeLines, activeIndex])

  if (!song) return null

  return (
    <div
      className={`player-fullscreen-live-lyrics-row ${className}`}
      onClick={onOpenLyrics}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpenLyrics?.()
        }
      }}
      title="Click to view full interactive lyrics"
      aria-label={`Current lyric: ${currentDisplayText}. Tap to open lyrics.`}
    >
      <div className="player-fullscreen-live-lyrics-pill">
        {/* If the music is playing, show the music symbol */}
        {isPlaying && (
          <span className="player-live-lyric-music-symbol" aria-label="Music playing" title="Playing">
            <Music size={15} className="player-live-lyric-music-icon" />
            <span className="player-live-note-glyph">♪</span>
          </span>
        )}

        {/* Animated active lyric line text */}
        <div className="player-live-lyric-text-wrapper">
          <AnimatePresence mode="wait">
            <motion.p
              key={`${activeIndex}-${currentDisplayText}`}
              initial={{ opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -3 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="player-live-lyric-text"
            >
              {activeLines && activeIndex >= 0 && activeLines[activeIndex]?.words?.length && karaokeMode !== 'off' ? (
                <KaraokeWordLine
                  line={activeLines[activeIndex]}
                  isActive={true}
                  karaokeMode={karaokeMode}
                  isPlaying={isPlaying}
                />
              ) : (
                currentDisplayText
              )}
            </motion.p>
          </AnimatePresence>
        </div>

        {/* Micro cue to open full lyrics */}
        <span className="player-live-lyric-cue" aria-hidden="true" title="Open full lyrics">
          <Mic2 size={13} className="player-live-lyric-mic-icon" />
        </span>
      </div>
    </div>
  )
}
