'use client'

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, type ReactNode } from 'react'
import { usePlayer } from './PlayerContext'
import { environmentEngine } from '../services/theme/environmentEngine'
import { DEFAULT_HEARTTUNE_PALETTE, type PlayerPalette } from '../services/playerPaletteService'
import { audioAnalysisService } from '../services/visualizer/audioAnalysisService'
import { smartMixEngine } from '../services/smartmix/smartMixEngine'
import { getArtworkUrl } from '../lib/utils/artwork'

export interface ExperienceContextType {
  palette: PlayerPalette
  isVisualizerEnabled: boolean
  toggleVisualizer: () => void
  visualizerIntensity: number
  setVisualizerIntensity: (intensity: number) => void
  isSmartMixEnabled: boolean
  toggleSmartMix: () => void
  transitionState: 'idle' | 'morphing'
}

const ExperienceContext = createContext<ExperienceContextType | null>(null)

export function ExperienceProvider({ children }: { children: ReactNode }) {
  const { currentSong } = usePlayer()

  const [palette, setPalette] = useState<PlayerPalette>(DEFAULT_HEARTTUNE_PALETTE)
  const [isVisualizerEnabled, setIsVisualizerEnabled] = useState(true)
  const [visualizerIntensity, setVisualizerIntensity] = useState(1.0)
  const [isSmartMixEnabled, setIsSmartMixEnabled] = useState(() => smartMixEngine.getIsEnabled())
  const [transitionState, setTransitionState] = useState<'idle' | 'morphing'>('idle')

  // Subscribe to dynamic environment color morphing
  useEffect(() => {
    return environmentEngine.subscribe((newPalette) => {
      setPalette(newPalette)
    })
  }, [])

  // Morph environment palette whenever currentSong changes
  useEffect(() => {
    if (!currentSong) return

    setTransitionState('morphing')
    const artworkUrl = getArtworkUrl(currentSong.image, '500x500') || getArtworkUrl(currentSong.image, '150x150') || ''

    void environmentEngine.transitionToArtwork(artworkUrl, currentSong.id).then(() => {
      setTransitionState('idle')
    })
  }, [currentSong?.id])

  const toggleVisualizer = useCallback(() => {
    setIsVisualizerEnabled((prev) => !prev)
  }, [])

  const toggleSmartMix = useCallback(() => {
    setIsSmartMixEnabled((prev) => {
      const next = !prev
      smartMixEngine.setIsEnabled(next)
      return next
    })
  }, [])

  const value = useMemo(
    () => ({
      palette,
      isVisualizerEnabled,
      toggleVisualizer,
      visualizerIntensity,
      setVisualizerIntensity,
      isSmartMixEnabled,
      toggleSmartMix,
      transitionState,
    }),
    [
      palette,
      isVisualizerEnabled,
      toggleVisualizer,
      visualizerIntensity,
      isSmartMixEnabled,
      toggleSmartMix,
      transitionState,
    ]
  )

  return (
    <ExperienceContext.Provider value={value}>
      {children}
    </ExperienceContext.Provider>
  )
}

export function useExperience() {
  const ctx = useContext(ExperienceContext)
  if (!ctx) {
    throw new Error('useExperience must be used within an ExperienceProvider')
  }
  return ctx
}
