'use client'

import React, { useEffect, useState, useMemo } from 'react'
import type { Song } from '../types'
import { getArtworkUrl } from '../lib/utils/artwork'
import { extractSongTheme, type SongTheme, fallbackTheme } from '../utils/theme'

interface DynamicPlayerBackgroundProps {
  song?: Song | null
  artworkUrl?: string
  className?: string
}

/**
 * DynamicPlayerBackground
 *
 * Implements a clean, elegant, static ambient background tied directly
 * to the song card theme (--song-surface-strong, --song-accent-soft, --song-secondary-glow).
 *
 * Key Principles:
 * 1. Zero Animation:
 *    No moving wave canvases, no deforming curves, no floating keyframes.
 *    Completely static, calm, and distraction-free while playing.
 * 2. 100% Song Card Themed:
 *    Accurately reflects the current track's album artwork color palette.
 * 3. Smooth Track Transitions:
 *    When songs switch, colors transition smoothly via CSS transition (600ms).
 * 4. High Contrast & Readability:
 *    Soft radial highlights provide depth while the dark surface strong base
 *    and vignette overlay ensure maximum contrast for artwork, controls, and typography.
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
  const seed = `${songId}-${songName}`

  const [theme, setTheme] = useState<SongTheme>(() => fallbackTheme(seed || 'hearttune'))

  useEffect(() => {
    let cancelled = false
    const loadTheme = async () => {
      const extracted = await extractSongTheme(artworkUrl, seed || 'hearttune')
      if (!cancelled) {
        setTheme(extracted)
      }
    }
    void loadTheme()
    return () => {
      cancelled = true
    }
  }, [artworkUrl, seed])

  const backgroundStyle = useMemo(() => {
    return {
      '--song-accent': theme.accent,
      '--song-accent-light': theme.accentLight || theme.accent,
      '--song-accent-dark': theme.accentDark || theme.accent,
      '--song-accent-soft': theme.accentSoft,
      '--song-accent-glow': theme.accentGlow,
      '--song-accent-contrast': theme.accentContrast || '#ffffff',
      '--song-secondary': theme.secondary || theme.accent,
      '--song-secondary-glow': theme.secondaryGlow || theme.accentGlow,
      '--song-surface': theme.surface,
      '--song-surface-strong': theme.surfaceStrong,
      '--song-surface-soft': theme.surfaceSoft || theme.surface,
    } as React.CSSProperties
  }, [theme])

  return (
    <div
      className={`player-song-theme-bg ${className}`}
      style={backgroundStyle}
      aria-hidden="true"
    >
      <div className="player-fullscreen-base" />
      <div className="player-fullscreen-backdrop-mesh" />
      <div className="player-fullscreen-overlay" />
    </div>
  )
}

export default DynamicPlayerBackground
