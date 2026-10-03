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

interface AuroraLayerProps {
  palette: PlayerPalette
  opacity?: number
  isExiting?: boolean
}

/**
 * Individual animated Aurora layer containing multi-layer radial glows,
 * flowing color streams, and dark foundation.
 */
function AuroraLayer({ palette, opacity = 1, isExiting = false }: AuroraLayerProps) {
  const style = useMemo(
    () =>
      ({
        '--aurora-dark-base': palette.darkBase,
        '--aurora-primary': palette.primary,
        '--aurora-secondary': palette.secondary,
        '--aurora-accent': palette.accent,
        '--aurora-tertiary': palette.tertiary,
        '--aurora-ambient-glow': palette.ambientGlow,
        '--aurora-secondary-glow': palette.secondaryGlow,
        '--aurora-accent-glow': palette.accentGlow,
        '--aurora-ribbon-glow': palette.ribbonGlow,
        opacity,
      } as React.CSSProperties),
    [palette, opacity]
  )

  return (
    <div
      className={`player-aurora-layer-container ${isExiting ? 'is-exiting' : 'is-active'}`}
      style={style}
      aria-hidden="true"
    >
      {/* 1. Dark foundational base */}
      <div className="player-aurora-base" />

      {/* 2. Large primary-color flowing radial glow */}
      <div className="player-aurora-glow player-aurora-primary" />

      {/* 3. Large secondary-color offset radial glow */}
      <div className="player-aurora-glow player-aurora-secondary" />

      {/* 4. Accent-color flowing light beam */}
      <div className="player-aurora-glow player-aurora-accent" />

      {/* 5. Subtle ambient curved aurora ribbon */}
      <div className="player-aurora-glow player-aurora-ribbon" />
    </div>
  )
}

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
  const [prevPalette, setPrevPalette] = useState<PlayerPalette | null>(null)
  const [isCrossfading, setIsCrossfading] = useState(false)

  // Track request version to strictly prevent stale asynchronous extractions from overwriting newer tracks
  const requestIdRef = useRef(0)
  const activeSongIdRef = useRef<string>(songId)
  const activeExtractionRef = useRef<{ songId: string; cancelled: boolean }>({
    songId,
    cancelled: false,
  })
  const crossfadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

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

      setCurrentPalette((current) => {
        if (current === next) return current
        setPrevPalette(current)
        setIsCrossfading(true)
        if (crossfadeTimerRef.current) clearTimeout(crossfadeTimerRef.current)
        crossfadeTimerRef.current = setTimeout(() => {
          setIsCrossfading(false)
          setPrevPalette(null)
        }, 1000)
        return next
      })

      if (typeof window !== 'undefined' && (window as unknown as { __HEARTTUNE_DEBUG_AURORA?: boolean }).__HEARTTUNE_DEBUG_AURORA) {
        console.debug(`[HeartTune Aurora] Track: "${songName}" (${forSongId}) | Req #${thisRequestId} | Palette:`, next)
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

  useEffect(() => {
    return () => {
      if (crossfadeTimerRef.current) clearTimeout(crossfadeTimerRef.current)
    }
  }, [])

  return (
    <div className={`player-aurora-root ${className}`} aria-hidden="true">
      {/* Previous layer fading out during smooth 1000ms crossfade */}
      {isCrossfading && prevPalette && (
        <AuroraLayer palette={prevPalette} opacity={0} isExiting />
      )}

      {/* Current layer active and fading in */}
      <AuroraLayer palette={currentPalette} opacity={1} />

      {/* Layer 5: Dark Vignette & Readability Overlay
          Ensures the center area (album artwork) and bottom controls stay crisp & readable */}
      <div className="player-aurora-vignette" />
      <div className="player-aurora-readability-overlay" />
    </div>
  )
}

export default DynamicPlayerBackground
