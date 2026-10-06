import type { LyricsLanguageMode } from './types'

const LYRICS_MODE_KEY = 'hearttune_lyrics_mode'
const LYRICS_MODE_EVENT = 'hearttune:lyrics_mode_changed'

/**
 * Gets the persisted user lyrics mode preference ('original' | 'tamil' | 'tanglish').
 * Defaults to 'original'.
 */
export function getLyricsModePreference(): LyricsLanguageMode {
  if (typeof window === 'undefined') return 'original'
  try {
    const stored = localStorage.getItem(LYRICS_MODE_KEY)
    if (stored === 'tamil' || stored === 'tanglish' || stored === 'original') {
      return stored
    }
  } catch {
    // Safe catch for restricted storage environments
  }
  return 'original'
}

/**
 * Sets and persists the user lyrics mode preference.
 */
export function setLyricsModePreference(mode: LyricsLanguageMode): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(LYRICS_MODE_KEY, mode)
    window.dispatchEvent(new CustomEvent(LYRICS_MODE_EVENT, { detail: { mode } }))
  } catch {
    // Safe catch
  }
}

/**
 * Subscribes to lyrics mode preference changes across tabs or components.
 */
export function subscribeLyricsModePreference(
  callback: (mode: LyricsLanguageMode) => void
): () => void {
  if (typeof window === 'undefined') return () => {}

  const handler = (e: Event) => {
    const detail = (e as CustomEvent<{ mode: LyricsLanguageMode }>).detail
    if (detail?.mode) {
      callback(detail.mode)
    }
  }

  window.addEventListener(LYRICS_MODE_EVENT, handler)
  return () => {
    window.removeEventListener(LYRICS_MODE_EVENT, handler)
  }
}
