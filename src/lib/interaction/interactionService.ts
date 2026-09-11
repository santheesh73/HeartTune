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
  timestamp?: number
  song?: Song
  context?: {
    device?: 'mobile' | 'desktop'
    query?: string
    playbackDuration?: number
  }
}

export interface CachedTasteState {
  userId: string
  vector: number[]
  topArtists: Record<string, number>
  skipCount: Record<string, number>
  playCount: Record<string, number>
  lastUpdated: number
}

// In-memory fallback cache for user taste states
const memoryTasteCache = new Map<string, CachedTasteState>()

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

/**
 * Records an interaction event and incrementally updates the user taste profile
 * using an Exponential Moving Average (EMA) so a single event does not wildly skew recommendations.
 */
export async function recordInteraction(event: InteractionEvent): Promise<void> {
  const { userId, trackId, eventType, song } = event
  if (!userId || !trackId) return

  // Retrieve current user taste state from cache
  let state = memoryTasteCache.get(userId)
  if (!state) {
    state = {
      userId,
      vector: new Array(EMBEDDING_DIM).fill(0),
      topArtists: {},
      skipCount: {},
      playCount: {},
      lastUpdated: Date.now(),
    }
    memoryTasteCache.set(userId, state)
  }

  // Determine weight
  let weight = INTERACTION_WEIGHTS[eventType] || 1.0
  if (eventType === 'skip') {
    const currentSkips = (state.skipCount[trackId] || 0) + 1
    state.skipCount[trackId] = currentSkips
    if (currentSkips >= 2) {
      weight = -5.0 // Repeated skip penalty
    }
  } else if (eventType === 'play') {
    const currentPlays = (state.playCount[trackId] || 0) + 1
    state.playCount[trackId] = currentPlays
    if (currentPlays >= 2) {
      weight = 3.0 // Repeat play positive signal
    }
  }

  // Update artist preferences
  if (song && song.artists?.primary?.length) {
    song.artists.primary.forEach((artist) => {
      const currentScore = state?.topArtists[artist.name] || 0
      const updated = Math.max(0, currentScore + weight)
      if (state) state.topArtists[artist.name] = updated
    })
  }

  // Incremental update to user vector using Exponential Moving Average (alpha = 0.05)
  if (song) {
    const trackVector = generateTrackEmbedding(song)
    const alpha = 0.05 * Math.abs(weight)
    const direction = weight >= 0 ? 1 : -1

    for (let i = 0; i < EMBEDDING_DIM; i++) {
      state.vector[i] = (1 - alpha) * state.vector[i] + alpha * direction * trackVector[i]
    }
    state.vector = normalizeVector(state.vector)
  }

  state.lastUpdated = Date.now()

  // Invalidate Redis recommendation caches
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('hearttune:recommendations-invalidate', {
          detail: { userId, trackId, eventType },
        })
      )
    }
  } catch {
    // Window event dispatch failed or running in server environment
  }
}

/**
 * Retrieves the user's cached taste state.
 */
export function getUserTasteState(userId: string): CachedTasteState | null {
  return memoryTasteCache.get(userId) || null
}
