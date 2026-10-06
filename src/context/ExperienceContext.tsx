'use client'

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, type ReactNode } from 'react'
import { usePlayer } from './PlayerContext'
import { environmentEngine } from '../services/theme/environmentEngine'
import { DEFAULT_HEARTTUNE_PALETTE, type PlayerPalette } from '../services/playerPaletteService'
import { audioAnalysisService } from '../services/visualizer/audioAnalysisService'
import { smartMixEngine } from '../services/smartmix/smartMixEngine'
import { getArtworkUrl } from '../lib/utils/artwork'

export type VisualizerMode = 'wave' | 'aurora' | 'particles' | 'spectrum' | 'pulse' | 'minimal' | 'bars'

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
  isAutoContinueVibe: boolean
  toggleAutoContinueVibe: () => void
  transitionState: 'idle' | 'morphing'
}

const ExperienceContext = createContext<ExperienceContextType | null>(null)

const VISUALIZER_MODE_KEY = 'hearttune_visualizer_mode'
const VISUALIZER_ENABLED_KEY = 'hearttune_visualizer_enabled'
const AUTO_CONTINUE_VIBE_KEY = 'hearttune_auto_continue_vibe'

const ORDERED_VISUALIZER_MODES: VisualizerMode[] = [
  'wave',
  'aurora',
  'particles',
  'spectrum',
  'pulse',
  'minimal',
]

export function ExperienceProvider({ children }: { children: ReactNode }) {
  const { currentSong } = usePlayer()

  const [palette, setPalette] = useState<PlayerPalette>(DEFAULT_HEARTTUNE_PALETTE)
  const [isVisualizerEnabled, setIsVisualizerEnabled] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(VISUALIZER_ENABLED_KEY)
        if (stored !== null) return stored === 'true'
      } catch {
        // Safe catch
      }
    }
    return true
  })
  const [visualizerMode, setVisualizerModeState] = useState<VisualizerMode>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(VISUALIZER_MODE_KEY) as VisualizerMode | null
        if (stored && ORDERED_VISUALIZER_MODES.includes(stored)) {
          return stored
        }
        if (stored === 'bars') return 'spectrum'
      } catch {
        // Safe catch
      }
    }
    return 'wave'
  })
  const [visualizerIntensity, setVisualizerIntensity] = useState(1.0)
  const [isSmartMixEnabled, setIsSmartMixEnabled] = useState(() => smartMixEngine.getIsEnabled())
  const [isAutoContinueVibe, setIsAutoContinueVibe] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(AUTO_CONTINUE_VIBE_KEY)
        if (stored !== null) return stored === 'true'
      } catch {
        // Safe catch
      }
    }
    return true
  })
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
    const artworkUrl = getArtworkUrl(currentSong.image, '150x150') || getArtworkUrl(currentSong.image, '500x500') || ''

    void environmentEngine.transitionToArtwork(artworkUrl, currentSong.id).then(() => {
      setTransitionState('idle')
    })
  }, [currentSong?.id])

  const toggleVisualizer = useCallback(() => {
    setIsVisualizerEnabled((prev) => {
      const next = !prev
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(VISUALIZER_ENABLED_KEY, String(next))
        } catch {
          // Safe catch
        }
      }
      return next
    })
  }, [])

  const setVisualizerMode = useCallback((mode: VisualizerMode) => {
    const canonicalMode = mode === 'bars' ? 'spectrum' : mode
    setVisualizerModeState(canonicalMode)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(VISUALIZER_MODE_KEY, canonicalMode)
      } catch {
        // Safe catch
      }
    }
  }, [])

  const cycleVisualizerMode = useCallback(() => {
    setVisualizerModeState((prev) => {
      const current = prev === 'bars' ? 'spectrum' : prev
      const currentIdx = ORDERED_VISUALIZER_MODES.indexOf(current)
      const nextIdx = (currentIdx + 1) % ORDERED_VISUALIZER_MODES.length
      const next = ORDERED_VISUALIZER_MODES[nextIdx]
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

  const toggleAutoContinueVibe = useCallback(() => {
    setIsAutoContinueVibe((prev) => {
      const next = !prev
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(AUTO_CONTINUE_VIBE_KEY, String(next))
        } catch {
          // Safe catch
        }
      }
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
      isAutoContinueVibe,
      toggleAutoContinueVibe,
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
      isAutoContinueVibe,
      toggleAutoContinueVibe,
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
