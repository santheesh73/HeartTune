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
 * Implements a crisp, attractive, continuously animated WAVE / AURORA background
 * for the Hearttune Now Playing player.
 *
 * Visual & Architectural Highlights:
 * 1. Definitive Wave Silhouettes:
 *    Instead of a hazy/muddy blur, each wave features a luminous, glowing crest
 *    contour line (player-wave-crest) and a silky translucent liquid light curtain
 *    (player-wave-body) with subtle internal ridges.
 * 2. Multi-Wave Composition:
 *    - Wave 1 (Primary): Flowing upper canopy wave.
 *    - Wave 2 (Secondary): Cascading right-side serpentine wave.
 *    - Wave 3 (Accent): Undulating lower horizon wave sweeping behind controls.
 *    - Wave 4 (Tertiary): Diagonal cross-flow ambient ribbon.
 * 3. Continuous Motion Without Jumps:
 *    Wave elements remain permanently mounted in the DOM. Their GPU keyframe motion
 *    never resets when tracks change.
 * 4. Smooth 1100ms Color Morphing:
 *    Colors interpolate smoothly through CSS SVG gradient stops and crest strokes.
 * 5. Concurrency & Cache Safety:
 *    Monotonic request IDs prevent stale async extractions from overwriting newer tracks,
 *    and dual-keyed cache guarantees instant zero-latency playback transitions.
 * 6. Zero Audio Analysis / Pure GPU Performance:
 *    Independent of audio engine; buttery 60-120fps motion on mobile without battery drain.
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
        '--aurora-primary-crest': currentPalette.primaryCrest || currentPalette.primary,
        '--aurora-secondary-crest': currentPalette.secondaryCrest || currentPalette.secondary,
        '--aurora-accent-crest': currentPalette.accentCrest || currentPalette.accent,
        '--aurora-tertiary-crest': currentPalette.tertiaryCrest || currentPalette.tertiary,
      } as React.CSSProperties),
    [currentPalette]
  )

  const primaryCrestColor = currentPalette.primaryCrest || currentPalette.primary
  const secondaryCrestColor = currentPalette.secondaryCrest || currentPalette.secondary
  const accentCrestColor = currentPalette.accentCrest || currentPalette.accent
  const tertiaryCrestColor = currentPalette.tertiaryCrest || currentPalette.tertiary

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
        {/* Wave 1: Primary Dominant Wave (Upper Canopy Flow) */}
        <div className="player-wave player-aurora-primary">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-primary" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.primary}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="40%"
                  stopColor={currentPalette.ambientGlow}
                  stopOpacity="0.48"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="80%"
                  stopColor={currentPalette.ambientGlow}
                  stopOpacity="0.15"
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

              <linearGradient id="aurora-crest-primary" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="transparent" stopOpacity="0" />
                <stop
                  offset="15%"
                  stopColor={primaryCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={primaryCrestColor}
                  stopOpacity="1"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={primaryCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop offset="100%" stopColor="transparent" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Silky translucent wave curtain */}
            <path
              className="player-wave-body player-wave-path-primary"
              d="M-80,-60 L1520,-60 L1520,240 C1280,140 1020,320 740,200 C480,90 240,280 -80,170 Z"
              fill="url(#aurora-grad-primary)"
            />

            {/* Luminous, crisp wave crest line */}
            <path
              className="player-wave-crest"
              d="M-80,170 C240,280 480,90 740,200 C1020,320 1280,140 1520,240"
              fill="none"
              stroke="url(#aurora-crest-primary)"
              strokeWidth="2.2"
            />

            {/* Delicate internal contour ridge */}
            <path
              className="player-wave-ridge"
              d="M-80,100 C240,190 480,40 740,130 C1020,230 1280,80 1520,160"
              fill="none"
              stroke="url(#aurora-crest-primary)"
              strokeWidth="1.2"
              strokeOpacity="0.38"
            />
          </svg>
        </div>

        {/* Wave 2: Secondary Offset Wave (Right-Side Cascade) */}
        <div className="player-wave player-aurora-secondary">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-secondary" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.secondary}
                  stopOpacity="0.72"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="45%"
                  stopColor={currentPalette.secondaryGlow}
                  stopOpacity="0.45"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="80%"
                  stopColor={currentPalette.secondaryGlow}
                  stopOpacity="0.14"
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

              <linearGradient id="aurora-crest-secondary" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="transparent" stopOpacity="0" />
                <stop
                  offset="20%"
                  stopColor={secondaryCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="55%"
                  stopColor={secondaryCrestColor}
                  stopOpacity="1"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={secondaryCrestColor}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop offset="100%" stopColor="transparent" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Silky wave curtain */}
            <path
              className="player-wave-body player-wave-path-secondary"
              d="M1520,-50 L1520,950 L950,950 C1160,780 1380,620 1240,430 C1100,240 1320,110 1520,-50 Z"
              fill="url(#aurora-grad-secondary)"
            />

            {/* Luminous crest line */}
            <path
              className="player-wave-crest"
              d="M1520,-50 C1320,110 1100,240 1240,430 C1380,620 1160,780 950,950"
              fill="none"
              stroke="url(#aurora-crest-secondary)"
              strokeWidth="2.2"
            />

            {/* Internal ridge */}
            <path
              className="player-wave-ridge"
              d="M1520,60 C1380,190 1200,310 1320,490 C1440,670 1260,820 1060,950"
              fill="none"
              stroke="url(#aurora-crest-secondary)"
              strokeWidth="1.2"
              strokeOpacity="0.38"
            />
          </svg>
        </div>

        {/* Wave 3: Accent Wave (Lower Horizon & Controls Sweep) */}
        <div className="player-wave player-aurora-accent">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-accent" x1="0%" y1="100%" x2="0%" y2="0%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.accent}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="45%"
                  stopColor={currentPalette.accentGlow}
                  stopOpacity="0.48"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="80%"
                  stopColor={currentPalette.accentGlow}
                  stopOpacity="0.16"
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

              <linearGradient id="aurora-crest-accent" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="transparent" stopOpacity="0" />
                <stop
                  offset="15%"
                  stopColor={accentCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={accentCrestColor}
                  stopOpacity="1"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={accentCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop offset="100%" stopColor="transparent" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Silky wave curtain */}
            <path
              className="player-wave-body player-wave-path-accent"
              d="M-80,620 C220,490 480,710 820,570 C1160,450 1380,660 1520,550 L1520,960 L-80,960 Z"
              fill="url(#aurora-grad-accent)"
            />

            {/* Luminous crest line */}
            <path
              className="player-wave-crest"
              d="M-80,620 C220,490 480,710 820,570 C1160,450 1380,660 1520,550"
              fill="none"
              stroke="url(#aurora-crest-accent)"
              strokeWidth="2.2"
            />

            {/* Internal ridge */}
            <path
              className="player-wave-ridge"
              d="M-80,710 C220,600 480,790 820,670 C1160,560 1380,740 1520,650"
              fill="none"
              stroke="url(#aurora-crest-accent)"
              strokeWidth="1.2"
              strokeOpacity="0.38"
            />
          </svg>
        </div>

        {/* Wave 4: Tertiary / Supporting Ribbon Wave (Diagonal Cross-Flow) */}
        <div className="player-wave player-aurora-ribbon">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-ribbon" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.tertiary}
                  stopOpacity="0.65"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={currentPalette.ribbonGlow}
                  stopOpacity="0.40"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={currentPalette.ribbonGlow}
                  stopOpacity="0.14"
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

              <linearGradient id="aurora-crest-ribbon" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="transparent" stopOpacity="0" />
                <stop
                  offset="20%"
                  stopColor={tertiaryCrestColor}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={tertiaryCrestColor}
                  stopOpacity="0.95"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={tertiaryCrestColor}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop offset="100%" stopColor="transparent" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Silky ribbon body */}
            <path
              className="player-wave-body player-wave-path-ribbon"
              d="M-80,340 C260,200 520,500 880,340 C1220,190 1380,460 1520,350 L1520,490 C1380,620 1200,360 880,500 C520,650 240,380 -80,520 Z"
              fill="url(#aurora-grad-ribbon)"
            />

            {/* Luminous crest line */}
            <path
              className="player-wave-crest"
              d="M-80,340 C260,200 520,500 880,340 C1220,190 1380,460 1520,350"
              fill="none"
              stroke="url(#aurora-crest-ribbon)"
              strokeWidth="2.0"
            />
          </svg>
        </div>
      </div>

      {/* Layer 5: Dark Center Vignette Layer
          Subtly clears the center for the album artwork to pop crisply in 3D
          while leaving the surrounding glowing wave crests vibrant */}
      <div className="player-aurora-vignette" />

      {/* Layer 6: Readability Overlay
          Ensures the top status bar / header and bottom playback controls stay sharp */}
      <div className="player-aurora-readability-overlay" />
    </div>
  )
}

export default DynamicPlayerBackground
