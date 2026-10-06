'use client'

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, type ReactNode } from 'react'
import { usePlayer } from './PlayerContext'
import { environmentEngine } from '../services/theme/environmentEngine'
import { DEFAULT_HEARTTUNE_PALETTE, type PlayerPalette } from '../services/playerPaletteService'
import { audioAnalysisService } from '../services/visualizer/audioAnalysisService'
import { smartMixEngine } from '../services/smartmix/smartMixEngine'
import { getArtworkUrl } from '../lib/utils/artwork'

export type VisualizerMode = 'wave' | 'aurora' | 'bars'

export interface ExperienceContextType {
  palette: PlayerPalette
  isVisualizerEnabled: boolean
  toggleVisualizer: () => void
  visualizerMode: VisualizerMode
  setVisualizerMode: (mode: VisualizerMode) => void
  cycleVisualizerMode: () => void
  visualizerIntensity: number
  setVisualizerIntensity: (intensity: number) => void
  isSmartMixEnabled: boolean
  toggleSmartMix: () => void
  transitionState: 'idle' | 'morphing'
}

const ExperienceContext = createContext<ExperienceContextType | null>(null)

const VISUALIZER_MODE_KEY = 'hearttune_visualizer_mode'

export function ExperienceProvider({ children }: { children: ReactNode }) {
  const { currentSong } = usePlayer()

  const [palette, setPalette] = useState<PlayerPalette>(DEFAULT_HEARTTUNE_PALETTE)
  const [isVisualizerEnabled, setIsVisualizerEnabled] = useState(false)
  const [visualizerMode, setVisualizerModeState] = useState<VisualizerMode>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(VISUALIZER_MODE_KEY)
        if (stored === 'wave' || stored === 'aurora' || stored === 'bars') {
          return stored
        }
      } catch {
        // Safe catch
      }
    }
    return 'wave'
  })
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

  const setVisualizerMode = useCallback((mode: VisualizerMode) => {
    setVisualizerModeState(mode)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(VISUALIZER_MODE_KEY, mode)
      } catch {
        // Safe catch
      }
    }
  }, [])

  const cycleVisualizerMode = useCallback(() => {
    setVisualizerModeState((prev) => {
      const next: VisualizerMode = prev === 'wave' ? 'aurora' : prev === 'aurora' ? 'bars' : 'wave'
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(VISUALIZER_MODE_KEY, next)
        } catch {
          // Safe catch
        }
      }
      return next
    })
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
      visualizerMode,
      setVisualizerMode,
      cycleVisualizerMode,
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
      visualizerMode,
      setVisualizerMode,
      cycleVisualizerMode,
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
