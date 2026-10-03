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

  const songSeed = useMemo(() => {
    if (!song) return 'default'
    return `${song.id}-${song.name}`
  }, [song])

  // Try immediate cache lookup for instant zero-flash render
  const initialPalette = useMemo(() => {
    return getCachedPalette(artworkUrl, songSeed) || DEFAULT_HEARTTUNE_PALETTE
  }, [artworkUrl, songSeed])

  const [currentPalette, setCurrentPalette] = useState<PlayerPalette>(initialPalette)
  const [prevPalette, setPrevPalette] = useState<PlayerPalette | null>(null)
  const [isCrossfading, setIsCrossfading] = useState(false)

  // Track active request to cancel/ignore stale extractions on rapid track skips
  const activeExtractionRef = useRef<{ songId: string; cancelled: boolean }>({
    songId: song?.id || '',
    cancelled: false,
  })
  const crossfadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    // Invalidate any in-flight extraction from previous track
    activeExtractionRef.current.cancelled = true
    const currentSongId = song?.id || ''
    const currentSeed = songSeed

    const thisExtraction = { songId: currentSongId, cancelled: false }
    activeExtractionRef.current = thisExtraction

    const applyNewPalette = (next: PlayerPalette) => {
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
    }

    // If cached, immediately apply palette without waiting
    const cached = getCachedPalette(artworkUrl, currentSeed)
    if (cached) {
      applyNewPalette(cached)
      return
    }

    // Extract asynchronously
    let isMounted = true
    void extractArtworkPalette(artworkUrl, currentSeed).then((newPalette) => {
      if (!isMounted || thisExtraction.cancelled) return
      applyNewPalette(newPalette)
    })

    return () => {
      isMounted = false
      thisExtraction.cancelled = true
    }
  }, [artworkUrl, songSeed, song?.id])

  useEffect(() => {
    return () => {
      if (crossfadeTimerRef.current) clearTimeout(crossfadeTimerRef.current)
    }
  }, [])

  return (
    <div className={`player-aurora-root ${className}`} aria-hidden="true">
      {/* Previous layer fading out during crossfade */}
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
