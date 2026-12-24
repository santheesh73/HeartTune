import type { Song } from '../../types'
import { findRelatedSongs } from '../../lib/search/relatedSongsEngine'
import { getAlbum, filterFullSongs, searchSongs } from '../../api/saavn'
import { areSongsDuplicate } from '../../lib/utils/queueDeduplication'
import { generateTrackEmbedding, cosineSimilarity } from '../../lib/recommendation/embeddings'
import { offlineRepository } from '../../utils/downloads'
import { detectMoodProfile, calculateMoodCompatibility } from '../mood/moodEngine'

const SMART_MIX_STORAGE_KEY = 'hearttune_smart_mix_enabled'
const SKIPPED_TRACKS_KEY = 'hearttune_recent_skips'

export interface SmartMixSessionContext {
  currentSong: Song | null
  queue: Song[]
  queueIndex: number
  likedSongIds?: Set<string>
  language?: string
}

export interface SmartMixCandidateScore {
  song: Song
  score: number
  reasons: string[]
}

export interface SmartMixScoringOptions {
  likedSongIds?: Set<string>
  recentlySkippedIds?: Set<string>
  recentlyPlayedIds?: Set<string>
  language?: string
}

/**
 * Calculates multi-signal Smart Mix alignment score between candidate and current song.
 * Formula:
 * score = (embeddingSim * 0.40) + (artistAffinity * 0.25) + (languageMatch * 0.15)
 *         + (moodAffinity * 0.15) + (userLikedBonus * 0.10) + (albumBonus * 0.10)
 *         - (recentlyPlayedPenalty * 0.35) - (skipPenalty * 0.45)
 */
export function calculateSmartMixScore(
  cand: Song,
  currentSong: Song,
  options: SmartMixScoringOptions = {}
): { score: number; reasons: string[] } {
  let score = 0.5
  const reasons: string[] = []
  const {
    likedSongIds = new Set(),
    recentlySkippedIds = new Set(),
    recentlyPlayedIds = new Set(),
    language = 'all',
  } = options

  const refEmbedding = generateTrackEmbedding(currentSong)
  const refArtist = (currentSong.artists?.primary?.[0]?.name || '').toLowerCase()
  const refLang = (currentSong.language || language || '').toLowerCase()

  // Signal A: Vector Embedding Similarity (weight: 0.40)
  const candVec = generateTrackEmbedding(cand)
  const sim = cosineSimilarity(refEmbedding, candVec)
  score += sim * 0.4
  reasons.push(`Embedding sim: ${(sim * 0.4).toFixed(2)}`)

  // Signal B: Artist Affinity (weight: 0.25)
  const candArtist = (cand.artists?.primary?.[0]?.name || '').toLowerCase()
  if (refArtist && candArtist === refArtist) {
    score += 0.25
    reasons.push('Same primary artist (+0.25)')
  } else if (
    cand.artists?.primary?.some(
      (a) => a.name.toLowerCase().includes(refArtist) || refArtist.includes(a.name.toLowerCase())
    )
  ) {
    score += 0.15
    reasons.push('Collaborator overlap (+0.15)')
  }

  // Signal C: Language continuity (weight: 0.15)
  const candLang = (cand.language || '').toLowerCase()
  if (refLang && candLang === refLang) {
    score += 0.15
    reasons.push('Language alignment (+0.15)')
  }

  // Signal D: Same album continuity (weight: 0.10)
  if (currentSong.album?.id && cand.album?.id && currentSong.album.id === cand.album.id) {
    score += 0.10
    reasons.push('Album coherence (+0.10)')
  }

  // Signal E: User liked bonus (weight: 0.10)
  if (likedSongIds.has(cand.id)) {
    score += 0.10
    reasons.push('User favorite track (+0.10)')
  }

  // Signal F: Mood & Energy Alignment (weight: 0.15)
  try {
    const refMood = detectMoodProfile(currentSong)
    const candMood = detectMoodProfile(cand)
    const moodCompat = calculateMoodCompatibility(refMood, candMood)
    const moodScore = moodCompat * 0.15
    score += moodScore
    reasons.push(`Mood affinity (${refMood.mood} -> ${candMood.mood}): +${moodScore.toFixed(2)}`)
  } catch {
    // Safe fallback
  }

  // Signal G: Discovery bonus (encourages fresh variety in same vibe, weight: 0.08)
  if (refArtist && candArtist !== refArtist && sim > 0.65) {
    score += 0.08
    reasons.push('Vibe discovery bonus (+0.08)')
  }

  // Signal H: Popularity fit (weight: 0.05)
  if (currentSong.playCount && cand.playCount) {
    const ratio = Math.min(currentSong.playCount, cand.playCount) / Math.max(currentSong.playCount, cand.playCount)
    if (ratio > 0.2) {
      score += 0.05
      reasons.push('Popularity coherence (+0.05)')
    }
  }

  // Penalties:
  // Duplicate song penalty (-0.85)
  if (areSongsDuplicate(currentSong, cand)) {
    score -= 0.85
    reasons.push('Duplicate song penalty (-0.85)')
  }

  // Skip penalty
  if (recentlySkippedIds.has(cand.id)) {
    score -= 0.45
    reasons.push('Recent skip penalty (-0.45)')
  }

  // Recently played penalty
  if (recentlyPlayedIds.has(cand.id)) {
    score -= 0.35
    reasons.push('Recently played penalty (-0.35)')
  }

  return { score, reasons }
}

class SmartMixEngine {
  private isEnabled: boolean = true
  private recentlySkippedIds: Set<string> = new Set()
  private recentlyPlayedIds: Set<string> = new Set()

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(SMART_MIX_STORAGE_KEY)
        if (stored !== null) {
          this.isEnabled = stored === 'true'
        }
        const skipsRaw = sessionStorage.getItem(SKIPPED_TRACKS_KEY)
        if (skipsRaw) {
          const parsed = JSON.parse(skipsRaw) as string[]
          this.recentlySkippedIds = new Set(parsed)
        }
      } catch {
        // Safe catch
      }
    }
  }

  getIsEnabled(): boolean {
    return this.isEnabled
  }

  setIsEnabled(enabled: boolean): void {
    this.isEnabled = enabled
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(SMART_MIX_STORAGE_KEY, String(enabled))
      } catch {
        // Safe catch
      }
    }
  }

  recordTrackSkip(songId: string): void {
    if (!songId) return
    this.recentlySkippedIds.add(songId)
    if (typeof window !== 'undefined') {
      try {
        const arr = Array.from(this.recentlySkippedIds).slice(-20)
        sessionStorage.setItem(SKIPPED_TRACKS_KEY, JSON.stringify(arr))
      } catch {
        // Safe catch
      }
    }
  }

  /** Forgets this session's skips and plays, for when another user signs in. */
  resetSession(): void {
    this.recentlySkippedIds.clear()
    this.recentlyPlayedIds.clear()
    try {
      sessionStorage.removeItem(SKIPPED_TRACKS_KEY)
    } catch {
      // Safe catch
    }
  }

  recordTrackPlayed(songId: string): void {
    if (!songId) return
    this.recentlyPlayedIds.add(songId)
    // Remove from skipped if user listened through
    this.recentlySkippedIds.delete(songId)
  }

  /**
   * Discovers and ranks contextually aligned songs to "Continue the Vibe".
   */
  async getNextVibeTracks(
    context: SmartMixSessionContext,
    targetCount = 6
  ): Promise<Song[]> {
    const { currentSong, queue, likedSongIds = new Set(), language = 'all' } = context
    if (!currentSong || !currentSong.id) return []

    // 1. Gather all existing IDs in the queue + recently played to avoid repeats
    const existingIds = new Set<string>()
    for (let i = 0; i < queue.length; i++) {
      const s = queue[i]
      if (s?.id) existingIds.add(s.id)
    }
    existingIds.add(currentSong.id)

    // 2. Multi-source candidate pooling (Online + Offline fallback)
    const candidatePool = new Map<string, Song>()
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine

    if (isOffline) {
      // Offline mode: populate Smart Mix directly from local downloaded music
      try {
        const downloaded = await offlineRepository.getDownloadedSongs()
        for (const entry of downloaded) {
          if (entry.song?.id && !existingIds.has(entry.song.id) && !areSongsDuplicate(currentSong, entry.song)) {
            candidatePool.set(entry.song.id, entry.song)
          }
        }
      } catch {
        // Safe catch
      }
    } else {
      // Online mode: multi-tier contextual discovery
      // Pool A: Same soundtrack / album tracks (immediate narrative/mood continuity)
      if (currentSong.album?.id) {
        try {
          const albumData = await getAlbum(currentSong.album.id)
          if (albumData?.songs && Array.isArray(albumData.songs)) {
            const fullAlbumSongs = filterFullSongs(albumData.songs)
            for (const s of fullAlbumSongs) {
              if (s?.id && !existingIds.has(s.id) && !areSongsDuplicate(currentSong, s)) {
                candidatePool.set(s.id, s)
              }
            }
          }
        } catch {
          // Safe catch
        }
      }

      // Pool B: 32-dimensional vector embedding similarity via relatedSongsEngine
      try {
        const related = await findRelatedSongs({
          referenceSong: currentSong,
          query: currentSong.name,
          existingSongIds: existingIds,
          limit: 16,
        })
        for (const s of related) {
          if (s?.id && !existingIds.has(s.id) && !candidatePool.has(s.id)) {
            candidatePool.set(s.id, s)
          }
        }
      } catch {
        // Safe catch
      }

      // Pool C: Language-aligned discovery fallback if pool is sparse
      if (candidatePool.size < targetCount) {
        try {
          const artist = currentSong.artists?.primary?.[0]?.name || ''
          const searchRes = await searchSongs(`${artist} ${language !== 'all' ? language : ''}`.trim(), 1, 15)
          for (const s of filterFullSongs(searchRes.results || [])) {
            if (s?.id && !existingIds.has(s.id) && !candidatePool.has(s.id)) {
              candidatePool.set(s.id, s)
            }
          }
        } catch {
          // Safe catch
        }
      }

      // Fallback: If network failed or yielded zero candidates, fallback to local downloads
      if (candidatePool.size === 0) {
        try {
          const downloaded = await offlineRepository.getDownloadedSongs()
          for (const entry of downloaded) {
            if (entry.song?.id && !existingIds.has(entry.song.id) && !areSongsDuplicate(currentSong, entry.song)) {
              candidatePool.set(entry.song.id, entry.song)
            }
          }
        } catch {
          // Safe catch
        }
      }
    }

    const candidates = Array.from(candidatePool.values())
    if (candidates.length === 0) return []

    // 3. Multi-signal mathematical ranking formula:
    // score = (embeddingSim * 0.40) + (artistAffinity * 0.25) + (languageMatch * 0.15)
    //         + (userLikedBonus * 0.10) + (albumBonus * 0.10)
    //         - (recentlyPlayedPenalty * 0.35) - (skipPenalty * 0.45)
    const scored: SmartMixCandidateScore[] = candidates.map((cand) => {
      const { score, reasons } = calculateSmartMixScore(cand, currentSong, {
        likedSongIds,
        recentlySkippedIds: this.recentlySkippedIds,
        recentlyPlayedIds: this.recentlyPlayedIds,
        language,
      })
      return { song: cand, score, reasons }
    })

    // Sort by final score descending
    scored.sort((a, b) => b.score - a.score)

    // Tag songs as Smart Mix generated and return top targetCount
    return scored.slice(0, targetCount).map((item) => ({
      ...item.song,
      _userAdded: false,
      _smartMixGenerated: true,
      _queueUid: `${item.song.id}-vibe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    }))
  }
}

export const smartMixEngine = new SmartMixEngine()
