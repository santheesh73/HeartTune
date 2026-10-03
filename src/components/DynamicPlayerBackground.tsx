'use client'

import React, { useEffect, useState, useRef, useMemo } from 'react'
import type { Song } from '../types'
import { getArtworkUrl } from '../lib/utils/artwork'
import {
  extractArtworkPalette,
  getCachedPalette,
  DEFAULT_HEARTTUNE_PALETTE,
  type PlayerPalette,
} from '../services/playerPaletteService'

interface DynamicPlayerBackgroundProps {
  song?: Song | null
  artworkUrl?: string
  className?: string
}

/**
 * DynamicPlayerBackground
 *
 * Implements a continuous, artwork-driven animated WAVE / AURORA background
 * for the Hearttune Now Playing player.
 *
 * Architectural highlights:
 * 1. Waves are continuously flowing organic light shapes (broad, soft, blurred bezier paths).
 * 2. Unsynchronized motion across Wave 1 (primary), Wave 2 (secondary), Wave 3 (accent), Wave 4 (tertiary).
 * 3. NO MOTION RESET on track changes: wave containers remain persistently mounted in the DOM so
 *    their infinite keyframe animations continue without visible jumps or resets.
 * 4. Colors morph smoothly via CSS stop-color transitions over 1100ms.
 * 5. Monotonic request ID prevents stale asynchronous extractions from overwriting newer tracks.
 * 6. Dual-keyed cache (songId + artworkUrl) provides zero-latency transitions for queued/replayed songs.
 * 7. Protected center vignette layer keeps album artwork and player controls crisp and readable.
 * 8. Zero audio analysis, zero CPU JS loops: 100% GPU compositor-driven for buttery mobile playback.
 */
export function DynamicPlayerBackground({
  song,
  artworkUrl: explicitArtworkUrl,
  className = '',
}: DynamicPlayerBackgroundProps) {
  const artworkUrl = useMemo(() => {
    if (explicitArtworkUrl) return explicitArtworkUrl
    if (!song) return ''
    return getArtworkUrl(song.image, '500x500') || getArtworkUrl(song.image, '150x150') || ''
  }, [song, explicitArtworkUrl])

  const songId = song?.id || ''
  const songName = song?.name || ''

  // Stable track key bound to both track ID and artwork URL
  const trackKey = useMemo(() => {
    if (!songId && !artworkUrl) return 'default'
    return `${songId}::${artworkUrl}`
  }, [songId, artworkUrl])

  // Immediate cache lookup for zero-flash initial render
  const initialPalette = useMemo(() => {
    return getCachedPalette(songId, artworkUrl) || DEFAULT_HEARTTUNE_PALETTE
  }, [songId, artworkUrl])

  const [currentPalette, setCurrentPalette] = useState<PlayerPalette>(initialPalette)

  // Track request version to strictly prevent stale asynchronous extractions from overwriting newer tracks
  const requestIdRef = useRef(0)
  const activeSongIdRef = useRef<string>(songId)
  const activeExtractionRef = useRef<{ songId: string; cancelled: boolean }>({
    songId,
    cancelled: false,
  })

  useEffect(() => {
    const currentSongId = songId
    const currentArtworkUrl = artworkUrl
    activeSongIdRef.current = currentSongId

    // Invalidate any previous in-flight extraction
    activeExtractionRef.current.cancelled = true
    const thisExtraction = { songId: currentSongId, cancelled: false }
    activeExtractionRef.current = thisExtraction

    const thisRequestId = ++requestIdRef.current

    const applyNewPalette = (next: PlayerPalette, forSongId: string) => {
      // Abort if track changed while resolving
      if (activeSongIdRef.current !== forSongId) return

      setCurrentPalette(next)

      if (
        typeof window !== 'undefined' &&
        (window as unknown as { __HEARTTUNE_DEBUG_AURORA?: boolean }).__HEARTTUNE_DEBUG_AURORA
      ) {
        console.debug(
          `[HeartTune Wave] TRACK: "${songName}" | TRACK_ID: ${forSongId} | REQ_ID: #${thisRequestId}`,
          `\nARTWORK: ${currentArtworkUrl}`,
          `\nCACHE_KEY: ${currentSongId}::${currentArtworkUrl}`,
          `\nFINAL_PALETTE:`,
          {
            primary: next.primary,
            secondary: next.secondary,
            accent: next.accent,
            tertiary: next.tertiary,
            darkBase: next.darkBase,
          }
        )
      }
    }

    // 1. If already cached, apply immediately without delay
    const cached = getCachedPalette(currentSongId, currentArtworkUrl)
    if (cached) {
      applyNewPalette(cached, currentSongId)
      return
    }

    // 2. Asynchronously extract palette from the active track's album artwork
    let isMounted = true
    void extractArtworkPalette(currentArtworkUrl, currentSongId, songName).then((newPalette) => {
      // Stale async result prevention:
      // Discard if component unmounted, request cancelled, or a newer song request has been initiated
      if (!isMounted || thisExtraction.cancelled || thisRequestId !== requestIdRef.current) {
        return
      }
      if (activeSongIdRef.current !== currentSongId) {
        return
      }

      applyNewPalette(newPalette, currentSongId)
    })

    return () => {
      isMounted = false
      thisExtraction.cancelled = true
    }
  }, [trackKey, songId, artworkUrl, songName])

  // Stop-color transition style applied to SVG stops for smooth 1100ms palette morphing
  const stopTransitionStyle = useMemo(
    () => ({
      transition: 'stop-color 1100ms cubic-bezier(0.4, 0, 0.2, 1)',
    }),
    []
  )

  const rootStyle = useMemo(
    () =>
      ({
        '--aurora-dark-base': currentPalette.darkBase,
        '--aurora-primary': currentPalette.primary,
        '--aurora-secondary': currentPalette.secondary,
        '--aurora-accent': currentPalette.accent,
        '--aurora-tertiary': currentPalette.tertiary,
        '--aurora-ambient-glow': currentPalette.ambientGlow,
        '--aurora-secondary-glow': currentPalette.secondaryGlow,
        '--aurora-accent-glow': currentPalette.accentGlow,
        '--aurora-ribbon-glow': currentPalette.ribbonGlow,
      } as React.CSSProperties),
    [currentPalette]
  )

  return (
    <div
      className={`player-aurora-root ${className}`}
      style={rootStyle}
      aria-hidden="true"
    >
      {/* Layer 1: Foundational Dark Tinted Base */}
      <div
        className="player-aurora-base"
        style={{
          background: currentPalette.darkBase,
          transition: 'background 1200ms cubic-bezier(0.4, 0, 0.2, 1)',
        }}
      />

      {/* Persistent Wave Motion Stage:
          All 4 wave containers remain permanently mounted.
          Their GPU keyframe motion continues continuously without resetting on track changes. */}
      <div className="player-wave-stage">
        {/* Wave 1: Primary Dominant Wave (Upper-Left & Canopy Sweep) */}
        <div className="player-wave player-aurora-primary">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-primary" x1="20%" y1="0%" x2="80%" y2="100%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.primary}
                  stopOpacity="0.88"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="45%"
                  stopColor={currentPalette.ambientGlow}
                  stopOpacity="0.65"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={currentPalette.ambientGlow}
                  stopOpacity="0.22"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="100%"
                  stopColor="transparent"
                  stopOpacity="0"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
              </linearGradient>
            </defs>
            <path
              className="player-wave-path player-wave-path-primary"
              d="M-100,-100 L1600,-100 L1600,280 C1300,160 1060,420 780,270 C520,130 300,340 -100,200 Z"
              fill="url(#aurora-grad-primary)"
            />
          </svg>
        </div>

        {/* Wave 2: Secondary Offset Wave (Upper-Right & Mid-Right Flow) */}
        <div className="player-wave player-aurora-secondary">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-secondary" x1="100%" y1="10%" x2="0%" y2="90%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.secondary}
                  stopOpacity="0.82"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={currentPalette.secondaryGlow}
                  stopOpacity="0.55"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={currentPalette.secondaryGlow}
                  stopOpacity="0.18"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="100%"
                  stopColor="transparent"
                  stopOpacity="0"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
              </linearGradient>
            </defs>
            <path
              className="player-wave-path player-wave-path-secondary"
              d="M1600,-80 L750,-80 C880,160 680,390 940,540 C1180,680 1360,460 1600,600 Z"
              fill="url(#aurora-grad-secondary)"
            />
          </svg>
        </div>

        {/* Wave 3: Accent Wave (Lower-Left & Bottom Sweep) */}
        <div className="player-wave player-aurora-accent">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-accent" x1="15%" y1="100%" x2="85%" y2="20%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.accent}
                  stopOpacity="0.85"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="45%"
                  stopColor={currentPalette.accentGlow}
                  stopOpacity="0.58"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="80%"
                  stopColor={currentPalette.accentGlow}
                  stopOpacity="0.22"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="100%"
                  stopColor="transparent"
                  stopOpacity="0"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
              </linearGradient>
            </defs>
            <path
              className="player-wave-path player-wave-path-accent"
              d="M-120,1020 L-120,560 C160,670 360,450 660,610 C960,770 1240,580 1600,740 L1600,1020 Z"
              fill="url(#aurora-grad-accent)"
            />
          </svg>
        </div>

        {/* Wave 4: Tertiary / Supporting Ribbon Wave (Diagonal Cross-Current) */}
        <div className="player-wave player-aurora-ribbon">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-ribbon" x1="0%" y1="50%" x2="100%" y2="50%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.tertiary}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={currentPalette.ribbonGlow}
                  stopOpacity="0.48"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={currentPalette.ribbonGlow}
                  stopOpacity="0.18"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="100%"
                  stopColor="transparent"
                  stopOpacity="0"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
              </linearGradient>
            </defs>
            <path
              className="player-wave-path player-wave-path-ribbon"
              d="M-150,360 C240,240 480,580 840,430 C1200,280 1380,620 1650,510 C1650,700 1320,830 960,700 C600,570 300,790 -150,640 Z"
              fill="url(#aurora-grad-ribbon)"
            />
          </svg>
        </div>
      </div>

      {/* Layer 5: Dark Center Vignette Layer
          Protects the album artwork focal point at center (around 38% Y)
          while leaving surrounding glowing waves vibrant */}
      <div className="player-aurora-vignette" />

      {/* Layer 6: Readability Overlay
          Ensures the top status bar / header and bottom playback controls stay crisp & readable */}
      <div className="player-aurora-readability-overlay" />
    </div>
  )
}

export default DynamicPlayerBackground
