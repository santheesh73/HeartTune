'use client'

import React, { memo, useEffect, useState } from 'react'
import type { NormalizedLyricLine, KaraokeMode } from '../services/lyrics/types'
import { findActiveWordState, type ActiveWordState } from '../services/lyrics/sync'
import { playerProgressStore } from '../context/PlayerContext'

interface KaraokeWordLineProps {
  line: NormalizedLyricLine
  isActive: boolean
  isPast?: boolean
  karaokeMode?: KaraokeMode
  isPlaying?: boolean
  className?: string
}

const DEFAULT_INACTIVE_STATE: ActiveWordState = {
  wordIndex: -1,
  progress: 0,
  isLineComplete: false,
}

/**
 * KaraokeWordLine
 *
 * High-performance word-by-word karaoke lyrics renderer.
 *
 * Core Architecture:
 * - When inactive, renders static words or completed appearance without subscribing to playback RAF.
 * - When active, subscribes directly to the playerProgressStore to compute word timeline states
 *   using O(log W) binary search.
 * - Supports three modes:
 *     1. 'progressive': Continuous smooth color fill across syllables/words.
 *     2. 'word': Instantaneous step-by-step active word jumping.
 *     3. 'off': Falls back to line-level synchronization without word highlights.
 * - Fully preserves Tamil ligatures, punctuation, hyphens, and whitespace.
 * - Layout-shift free: uses color, gradient text-clip, and glow without changing font size or geometry.
 */
export const KaraokeWordLine = memo(function KaraokeWordLine({
  line,
  isActive,
  isPast = false,
  karaokeMode = 'progressive',
  isPlaying = false,
  className = '',
}: KaraokeWordLineProps) {
  const hasWordTimestamps = Boolean(line.words && line.words.length > 0)
  const isKaraokeActive = isActive && hasWordTimestamps && karaokeMode !== 'off'

  const [activeState, setActiveState] = useState<ActiveWordState>(() => {
    if (!isKaraokeActive) {
      return DEFAULT_INACTIVE_STATE
    }
    const currentMs = playerProgressStore.getState().progress * 1000
    return findActiveWordState(line.words!, currentMs)
  })

  // Subscribe to progress store ONLY when this specific line is currently active
  useEffect(() => {
    if (!isKaraokeActive || !line.words) {
      return
    }

    const words = line.words
    let lastProgress = -1
    let lastIndex = -2

    return playerProgressStore.subscribe((state) => {
      const currentMs = state.progress * 1000
      const nextState = findActiveWordState(words, currentMs)

      // Fast check to prevent redundant React re-renders:
      // In 'word' mode, only re-render when wordIndex changes.
      // In 'progressive' mode, re-render on index change or when progress advances by >= 2.5%.
      const indexChanged = nextState.wordIndex !== lastIndex
      const progressDelta = Math.abs(nextState.progress - lastProgress)

      if (indexChanged || (karaokeMode === 'progressive' && progressDelta >= 0.025)) {
        lastIndex = nextState.wordIndex
        lastProgress = nextState.progress
        setActiveState(nextState)
      }
    })
  }, [isKaraokeActive, line.words, karaokeMode])

  // Fallback: If line lacks word timestamps or karaoke is off, render text directly
  if (!hasWordTimestamps || karaokeMode === 'off') {
    return <span className={className}>{line.text || '♪'}</span>
  }

  const words = line.words!
  const isAllPast = isPast || (isActive && activeState.isLineComplete)

  return (
    <span className={`karaoke-line ${className}`}>
      {words.map((word, index) => {
        const isCurrentlyActive = isActive && activeState.wordIndex === index
        const isCompleted =
          isAllPast ||
          (isActive &&
            (activeState.wordIndex > index || (activeState.wordIndex === index && activeState.progress >= 1)))
        const isUpcoming = !isCurrentlyActive && !isCompleted

        let wordClass = 'karaoke-word'
        if (isCurrentlyActive) {
          wordClass += ' karaoke-word-active'
          if (karaokeMode === 'progressive') {
            wordClass += ' karaoke-progressive'
          }
        } else if (isCompleted) {
          wordClass += ' karaoke-word-completed'
        } else {
          wordClass += ' karaoke-word-upcoming'
        }

        const customStyle: React.CSSProperties & { [key: string]: string | number } = {}
        if (isCurrentlyActive && karaokeMode === 'progressive') {
          const pct = Math.round(activeState.progress * 100)
          customStyle['--word-progress'] = `${pct}%`
        }

        // Add trailing whitespace if original text does not contain it and not last word
        const needsTrailingSpace =
          index < words.length - 1 &&
          !word.text.endsWith(' ') &&
          !word.text.endsWith('\t') &&
          !word.text.endsWith('-')

        return (
          <React.Fragment key={`w-${index}-${word.startMs}`}>
            <span
              className={wordClass}
              style={customStyle as React.CSSProperties}
              data-start-ms={word.startMs}
              data-end-ms={word.endMs}
            >
              {word.text}
            </span>
            {needsTrailingSpace && ' '}
          </React.Fragment>
        )
      })}
    </span>
  )
})

export default KaraokeWordLine
