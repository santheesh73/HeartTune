'use client'

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, type ReactNode } from 'react'
import { usePlayer } from './PlayerContext'
import { environmentEngine } from '../services/theme/environmentEngine'
import { DEFAULT_HEARTTUNE_PALETTE, type PlayerPalette } from '../services/playerPaletteService'
import { audioAnalysisService } from '../services/visualizer/audioAnalysisService'
import { smartMixEngine } from '../services/smartmix/smartMixEngine'
import { getArtworkUrl } from '../lib/utils/artwork'

import {
  detectMoodProfile,
  getEffectiveVisualProfile,
  interpolateMoodVisualProfile,
  NEUTRAL_MOOD_PROFILE,
  DEFAULT_MOOD_VISUAL_PROFILE,
  type MoodProfile,
  type MoodVisualProfile,
  type MoodIntensityPreference,
} from '../services/mood/moodEngine'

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
  // Smart Music Mood Engine
  currentMood: MoodProfile
  moodVisualProfile: MoodVisualProfile
  isSmartMoodEnabled: boolean
  toggleSmartMood: () => void
  setSmartMoodEnabled: (enabled: boolean) => void
  visualIntensityPreference: MoodIntensityPreference
  setVisualIntensityPreference: (pref: MoodIntensityPreference) => void
}

const ExperienceContext = createContext<ExperienceContextType | null>(null)

const VISUALIZER_MODE_KEY = 'hearttune_visualizer_mode'
const VISUALIZER_ENABLED_KEY = 'hearttune_visualizer_enabled'
const AUTO_CONTINUE_VIBE_KEY = 'hearttune_auto_continue_vibe'
const SMART_MOOD_ENABLED_KEY = 'hearttune_smart_mood_enabled'
const INTENSITY_PREFERENCE_KEY = 'hearttune_visual_intensity_preference'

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

  // Smart Music Mood Engine State
  const [isSmartMoodEnabled, setIsSmartMoodEnabled] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(SMART_MOOD_ENABLED_KEY)
        if (stored !== null) return stored === 'true'
      } catch {
        // Safe catch
      }
    }
    return true
  })
  const [visualIntensityPreference, setVisualIntensityPreferenceState] = useState<MoodIntensityPreference>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(INTENSITY_PREFERENCE_KEY) as MoodIntensityPreference | null
        if (stored && (stored === 'subtle' || stored === 'balanced' || stored === 'dynamic')) {
          return stored
        }
      } catch {
        // Safe catch
      }
    }
    return 'balanced'
  })

  const [currentMood, setCurrentMood] = useState<MoodProfile>(() => {
    if (currentSong) {
      return detectMoodProfile(currentSong)
    }
    return NEUTRAL_MOOD_PROFILE
  })

  const [moodVisualProfile, setMoodVisualProfile] = useState<MoodVisualProfile>(() => {
    if (currentSong) {
      const mood = detectMoodProfile(currentSong)
      return getEffectiveVisualProfile(mood, 'balanced', true)
    }
    return DEFAULT_MOOD_VISUAL_PROFILE
  })

  // Subscribe to dynamic environment color morphing
  useEffect(() => {
    return environmentEngine.subscribe((newPalette) => {
      setPalette(newPalette)
    })
  }, [])

  // Morph environment palette & mood visual profile whenever currentSong changes
  useEffect(() => {
    if (!currentSong) return

    setTransitionState('morphing')
    const artworkUrl = getArtworkUrl(currentSong.image, '150x150') || getArtworkUrl(currentSong.image, '500x500') || ''

    // 1. Detect & set new song mood profile
    const targetMood = detectMoodProfile(currentSong)
    setCurrentMood(targetMood)

    const targetVisualProfile = getEffectiveVisualProfile(
      targetMood,
      visualIntensityPreference,
      isSmartMoodEnabled
    )

    // 2. Smoothly morph MoodVisualProfile without visual pops
    let animId: number | null = null
    const startProfile = { ...moodVisualProfile }
    const startTime = performance.now()
    const duration = targetVisualProfile.transitionDuration || 750

    const morphStep = (now: number) => {
      const elapsed = now - startTime
      const progress = Math.min(1, elapsed / duration)
      // Ease-in-out curve
      const eased = progress < 0.5 ? 2 * progress * progress : -1 + (4 - 2 * progress) * progress
      const interpolated = interpolateMoodVisualProfile(startProfile, targetVisualProfile, Math.max(0, Math.min(1, eased)))
      setMoodVisualProfile(interpolated)

      if (progress < 1) {
        animId = requestAnimationFrame(morphStep)
      } else {
        setMoodVisualProfile(targetVisualProfile)
      }
    }

    animId = requestAnimationFrame(morphStep)

    // 3. Coordinate with environment palette transition
    void environmentEngine.transitionToArtwork(artworkUrl, currentSong.id).then(() => {
      setTransitionState('idle')
    })

    return () => {
      if (animId !== null) {
        cancelAnimationFrame(animId)
      }
    }
  }, [currentSong?.id, visualIntensityPreference, isSmartMoodEnabled])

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

  const toggleSmartMood = useCallback(() => {
    setIsSmartMoodEnabled((prev) => {
      const next = !prev
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(SMART_MOOD_ENABLED_KEY, String(next))
        } catch {
          // Safe catch
        }
      }
      return next
    })
  }, [])

  const setSmartMoodEnabled = useCallback((enabled: boolean) => {
    setIsSmartMoodEnabled(enabled)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(SMART_MOOD_ENABLED_KEY, String(enabled))
      } catch {
        // Safe catch
      }
    }
  }, [])

  const setVisualIntensityPreference = useCallback((pref: MoodIntensityPreference) => {
    setVisualIntensityPreferenceState(pref)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(INTENSITY_PREFERENCE_KEY, pref)
      } catch {
        // Safe catch
      }
    }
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
      currentMood,
      moodVisualProfile,
      isSmartMoodEnabled,
      toggleSmartMood,
      setSmartMoodEnabled,
      visualIntensityPreference,
      setVisualIntensityPreference,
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
      currentMood,
      moodVisualProfile,
      isSmartMoodEnabled,
      toggleSmartMood,
      setSmartMoodEnabled,
      visualIntensityPreference,
      setVisualIntensityPreference,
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
