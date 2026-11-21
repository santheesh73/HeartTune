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
  theme?: SongTheme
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
  theme: propTheme,
  className = '',
  showVisualizer = true,
  dimmed = false,
}: DynamicPlayerBackgroundProps) {
  const {
    isPlaying,
  } = usePlayer()
  const {
    palette,
    visualizerIntensity,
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

  const [theme, setTheme] = useState<SongTheme>(() => propTheme || getCachedSongTheme(artworkUrl, seed || 'hearttune') || fallbackTheme(seed || 'hearttune'))

  useEffect(() => {
    if (propTheme) {
      setTheme(propTheme)
      return
    }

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
  }, [artworkUrl, seed, propTheme])

  const activeTheme = propTheme || theme

  const backgroundStyle = useMemo(() => {
    const brightness = isSmartMoodEnabled ? (moodVisualProfile?.brightness ?? 1.0) : 1.0
    const contrast = isSmartMoodEnabled ? (moodVisualProfile?.contrast ?? 1.0) : 1.0
    const saturation = isSmartMoodEnabled ? (moodVisualProfile?.saturation ?? 1.0) : 1.0
    const speedSec = isSmartMoodEnabled ? (22 / Math.max(0.3, moodVisualProfile?.gradientSpeed ?? 1.0)).toFixed(1) : '22.0'

    return {
      '--song-accent': activeTheme.accent || palette?.accent,
      '--song-accent-light': activeTheme.accentLight || palette?.primaryCrest || activeTheme.accent,
      '--song-accent-dark': activeTheme.accentDark || activeTheme.accent,
      '--song-accent-soft': activeTheme.accentSoft || palette?.ambientGlow,
      '--song-accent-glow': activeTheme.accentGlow || palette?.accentGlow,
      '--song-accent-contrast': activeTheme.accentContrast || '#ffffff',
      '--song-secondary': activeTheme.secondary || palette?.secondary || activeTheme.accent,
      '--song-secondary-glow': activeTheme.secondaryGlow || palette?.secondaryGlow || activeTheme.accentGlow,
      '--song-surface': activeTheme.surface,
      '--song-surface-strong': activeTheme.surfaceStrong,
      '--song-surface-soft': activeTheme.surfaceSoft || activeTheme.surface,
      // Mood Atmosphere Modulation
      '--mood-brightness': `${brightness}`,
      '--mood-contrast': `${contrast}`,
      '--mood-saturation': `${saturation}`,
      '--mood-speed': `${speedSec}s`,
    } as React.CSSProperties
  }, [activeTheme, palette, moodVisualProfile, isSmartMoodEnabled])

  const visualizerPalette = useMemo(() => {
    return {
      primary: activeTheme.accent || palette?.primary || 'rgb(225, 29, 72)',
      secondary: activeTheme.secondary || palette?.secondary || 'rgb(244, 63, 94)',
      accent: activeTheme.accentLight || palette?.accent || 'rgb(225, 29, 72)',
      tertiary: activeTheme.accentDark || palette?.tertiary || 'rgb(244, 114, 182)',
      darkBase: activeTheme.surfaceStrong || palette?.darkBase || '#07080a',
      ambientGlow: activeTheme.accentGlow || palette?.ambientGlow || 'rgba(225, 29, 72, 0.45)',
      secondaryGlow: activeTheme.secondaryGlow || palette?.secondaryGlow || 'rgba(244, 63, 94, 0.35)',
      accentGlow: activeTheme.accentGlow || palette?.accentGlow || 'rgba(225, 29, 72, 0.42)',
      ribbonGlow: activeTheme.accentSoft || palette?.ribbonGlow || 'rgba(225, 29, 72, 0.25)',
      primaryCrest: activeTheme.accentLight || palette?.primaryCrest || 'rgb(255, 68, 108)',
      secondaryCrest: activeTheme.secondary || palette?.secondaryCrest || 'rgb(251, 113, 133)',
      contrastText: activeTheme.accentContrast || '#ffffff',
    }
  }, [activeTheme, palette])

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

      {/* Audio-Reactive Particle Visualizer Layer Modulated by Mood */}
      {showVisualizer && (
        <HearttuneWaveVisualizer
          isPlaying={isPlaying}
          palette={visualizerPalette}
          moodVisualProfile={isSmartMoodEnabled ? moodVisualProfile : null}
          intensity={dimmed ? visualizerIntensity * 0.35 : visualizerIntensity}
          mode="particles"
          className={
            dimmed
              ? 'opacity-65 mix-blend-screen transition-opacity duration-500'
              : 'opacity-90 mix-blend-screen transition-opacity duration-500'
          }
        />
      )}

      <div className="player-fullscreen-overlay" />
      {dimmed && <div className="player-lyrics-backdrop-overlay" />}
    </div>
  )
}

export default DynamicPlayerBackground
