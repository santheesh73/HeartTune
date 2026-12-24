import type { Song } from '../../types'
import { generateTrackEmbedding, normalizeVector, EMBEDDING_DIM } from '../recommendation/embeddings'

export type InteractionEventType =
  | 'play'
  | 'skip'
  | 'save'
  | 'complete'
  | 'search_click'
  | 'repeat_play'

export interface InteractionEvent {
  userId: string
  trackId: string
  eventType: InteractionEventType
  song?: Song
}

export interface TasteState {
  vector: number[]
  topArtists: Record<string, number>
  skipCount: Record<string, number>
  playCount: Record<string, number>
}

/** The most recently touched artists/tracks kept per map, so storage stays small. */
const MAX_TRACKED_ENTRIES = 300

/**
 * Weights for user interaction events:
 * Positive: complete (+4.0), save (+5.0), repeat_play (+3.0), search_click (+2.5), play (+1.0)
 * Negative: skip (-3.0), repeated_skip (-5.0)
 */
export const INTERACTION_WEIGHTS: Record<InteractionEventType, number> = {
  complete: 4.0,
  save: 5.0,
  repeat_play: 3.0,
  search_click: 2.5,
  play: 1.0,
  skip: -3.0,
}

function storageKey(userId: string) {
  return `hearttune-taste:${userId}`
}

/** Sets a value as the newest entry and drops the oldest ones over the cap. */
function setCapped(map: Record<string, number>, key: string, value: number): Record<string, number> {
  const entries = Object.entries(map).filter(([k]) => k !== key)
  entries.push([key, value])
  return Object.fromEntries(entries.slice(-MAX_TRACKED_ENTRIES))
}

/**
 * Returns the taste learned on this device for a user, or null if there is none.
 * Recommendations are generated in the browser, so the taste is kept there too.
 */
export function getUserTasteState(userId: string): TasteState | null {
  try {
    const raw = localStorage.getItem(storageKey(userId))
    const state = raw ? (JSON.parse(raw) as TasteState) : null
    return state?.vector?.length === EMBEDDING_DIM && state.topArtists && state.skipCount && state.playCount
      ? state
      : null
  } catch {
    return null
  }
}

/** Tracks the user keeps skipping: skipped at least twice, and more often than played through. */
export function getAvoidedTrackIds(state: TasteState | null): Set<string> {
  if (!state) return new Set()
  return new Set(
    Object.entries(state.skipCount)
      .filter(([id, skips]) => skips >= 2 && skips * 2 > (state.playCount[id] || 0))
      .map(([id]) => id)
  )
}

/**
 * Records an interaction event and incrementally updates the user taste profile
 * using an Exponential Moving Average (EMA) so a single event does not wildly skew recommendations.
 * Never throws: learning must not interrupt playback.
 */
export function recordInteraction({ userId, trackId, eventType, song }: InteractionEvent): void {
  if (!userId || !trackId) return

  try {
    const state: TasteState = getUserTasteState(userId) || {
      vector: new Array(EMBEDDING_DIM).fill(0),
      topArtists: {},
      skipCount: {},
      playCount: {},
    }

    let weight = INTERACTION_WEIGHTS[eventType]
    if (eventType === 'skip') {
      const skips = (state.skipCount[trackId] || 0) + 1
      state.skipCount = setCapped(state.skipCount, trackId, skips)
      if (skips >= 2) {
        weight = -5.0 // Repeated skip penalty
      }
    } else if (eventType === 'play') {
      const plays = (state.playCount[trackId] || 0) + 1
      state.playCount = setCapped(state.playCount, trackId, plays)
      if (plays >= 2) {
        weight = INTERACTION_WEIGHTS.repeat_play
      }
    }

    if (song) {
      for (const artist of song.artists?.primary || []) {
        const score = Math.max(0, (state.topArtists[artist.name] || 0) + weight)
        state.topArtists = setCapped(state.topArtists, artist.name, score)
      }

      // Incremental update to user vector using Exponential Moving Average (alpha = 0.05)
      const trackVector = generateTrackEmbedding(song)
      const alpha = 0.05 * Math.abs(weight)
      const direction = weight >= 0 ? 1 : -1
      state.vector = normalizeVector(
        state.vector.map((v, i) => (1 - alpha) * v + alpha * direction * trackVector[i])
      )
    }

    localStorage.setItem(storageKey(userId), JSON.stringify(state))
  } catch {
    // Storage is full or unavailable
  }
}
