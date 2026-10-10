'use client'

import React, { useEffect, useState, useMemo } from 'react'
import type { Song } from '../types'
import { getArtworkUrl } from '../lib/utils/artwork'
import { extractSongTheme, getCachedSongTheme, type SongTheme, fallbackTheme } from '../utils/theme'
import { usePlayer } from '../context/PlayerContext'
import { useExperience } from '../context/ExperienceContext'
import HearttuneWaveVisualizer from './HearttuneWaveVisualizer'

interface DynamicPlayerBackgroundProps {
  song?: Song | null
  artworkUrl?: string
  className?: string
  showVisualizer?: boolean
  dimmed?: boolean
}

/**
 * DynamicPlayerBackground
 *
 * Implements HeartTune's signature cinematic ambient background.
 * Seamlessly integrates:
 * 1. Artwork-driven color environment with smooth perceptual interpolation.
 * 2. Real audio-reactive wave visualizer responding to bass, vocals, and energy.
 * 3. Deep dark foundation and vignette for accessible WCAG AAA contrast.
 */
export function DynamicPlayerBackground({
  song,
  artworkUrl: explicitArtworkUrl,
  className = '',
  showVisualizer = true,
  dimmed = false,
}: DynamicPlayerBackgroundProps) {
  const {
    isPlaying,
  } = usePlayer()
  const {
    palette,
    isVisualizerEnabled,
    visualizerIntensity,
    visualizerMode,
    moodVisualProfile,
    isSmartMoodEnabled,
  } = useExperience()

  const artworkUrl = useMemo(() => {
    if (explicitArtworkUrl) return explicitArtworkUrl
    if (!song) return ''
    return getArtworkUrl(song.image, '150x150') || getArtworkUrl(song.image, '500x500') || ''
  }, [song, explicitArtworkUrl])

  const songId = song?.id || ''
  const songName = song?.name || ''
  const seed = `${songId}-${songName}`

  const [theme, setTheme] = useState<SongTheme>(() => getCachedSongTheme(artworkUrl, seed || 'hearttune') || fallbackTheme(seed || 'hearttune'))

  useEffect(() => {
    let cancelled = false
    const cached = getCachedSongTheme(artworkUrl, seed || 'hearttune')
    if (cached) {
      setTheme(cached)
    }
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
    const brightness = isSmartMoodEnabled ? (moodVisualProfile?.brightness ?? 1.0) : 1.0
    const contrast = isSmartMoodEnabled ? (moodVisualProfile?.contrast ?? 1.0) : 1.0
    const saturation = isSmartMoodEnabled ? (moodVisualProfile?.saturation ?? 1.0) : 1.0
    const speedSec = isSmartMoodEnabled ? (22 / Math.max(0.3, moodVisualProfile?.gradientSpeed ?? 1.0)).toFixed(1) : '22.0'

    return {
      '--song-accent': theme.accent || palette?.accent,
      '--song-accent-light': theme.accentLight || palette?.primaryCrest || theme.accent,
      '--song-accent-dark': theme.accentDark || theme.accent,
      '--song-accent-soft': theme.accentSoft || palette?.ambientGlow,
      '--song-accent-glow': theme.accentGlow || palette?.accentGlow,
      '--song-accent-contrast': theme.accentContrast || '#ffffff',
      '--song-secondary': theme.secondary || palette?.secondary || theme.accent,
      '--song-secondary-glow': theme.secondaryGlow || palette?.secondaryGlow || theme.accentGlow,
      '--song-surface': theme.surface,
      '--song-surface-strong': theme.surfaceStrong,
      '--song-surface-soft': theme.surfaceSoft || theme.surface,
      // Mood Atmosphere Modulation
      '--mood-brightness': `${brightness}`,
      '--mood-contrast': `${contrast}`,
      '--mood-saturation': `${saturation}`,
      '--mood-speed': `${speedSec}s`,
    } as React.CSSProperties
  }, [theme, palette, moodVisualProfile, isSmartMoodEnabled])

  const visualizerPalette = useMemo(() => {
    return {
      primary: theme.accent || palette?.primary || 'rgb(225, 29, 72)',
      secondary: theme.secondary || palette?.secondary || 'rgb(244, 63, 94)',
      accent: theme.accentLight || palette?.accent || 'rgb(225, 29, 72)',
      tertiary: theme.accentDark || palette?.tertiary || 'rgb(244, 114, 182)',
      darkBase: theme.surfaceStrong || palette?.darkBase || '#07080a',
      ambientGlow: theme.accentGlow || palette?.ambientGlow || 'rgba(225, 29, 72, 0.45)',
      secondaryGlow: theme.secondaryGlow || palette?.secondaryGlow || 'rgba(244, 63, 94, 0.35)',
      accentGlow: theme.accentGlow || palette?.accentGlow || 'rgba(225, 29, 72, 0.42)',
      ribbonGlow: theme.accentSoft || palette?.ribbonGlow || 'rgba(225, 29, 72, 0.25)',
      primaryCrest: theme.accentLight || palette?.primaryCrest || 'rgb(255, 68, 108)',
      secondaryCrest: theme.secondary || palette?.secondaryCrest || 'rgb(251, 113, 133)',
      contrastText: theme.accentContrast || '#ffffff',
    }
  }, [theme, palette])

  return (
    <div
      className={`player-song-theme-bg ${className}`}
      style={backgroundStyle}
      aria-hidden="true"
    >
      <div className="player-fullscreen-base" />
      <div className="player-fullscreen-backdrop-mesh" />
      <div className="player-fullscreen-ambient-orb player-fullscreen-orb-1" />
      <div className="player-fullscreen-ambient-orb player-fullscreen-orb-2" />

      {/* Audio-Reactive Wave Visualizer Layer Modulated by Mood */}
      {showVisualizer && isVisualizerEnabled && (
        <HearttuneWaveVisualizer
          isPlaying={isPlaying}
          palette={visualizerPalette}
          moodVisualProfile={isSmartMoodEnabled ? moodVisualProfile : null}
          intensity={dimmed ? visualizerIntensity * 0.3 : visualizerIntensity}
          mode={visualizerMode}
          className={
            dimmed
              ? 'opacity-55 mix-blend-screen transition-opacity duration-500'
              : 'opacity-75 mix-blend-screen transition-opacity duration-500'
          }
        />
      )}

      <div className="player-fullscreen-overlay" />
      {dimmed && <div className="player-lyrics-backdrop-overlay" />}
    </div>
  )
}

export default DynamicPlayerBackground
