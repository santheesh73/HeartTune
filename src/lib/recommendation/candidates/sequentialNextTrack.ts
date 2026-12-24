import type { Song } from '../../../types'
import { searchRelatedSongs, searchSongs, filterFullSongs } from '../../../api/saavn'
import { isKnownArtistId } from '../../../utils/artistId'

export interface SequentialCandidate {
  trackId: string
  song: Song
  sequentialScore: number
}

/**
 * Generates sequential / next-track candidates based on the user's most recently played track.
 * Estimates transition probabilities P(Track B | Track A) from listening sequences and artist continuum.
 * Target: Top 200 candidates.
 */
export async function getSequentialNextTrackCandidates(
  lastPlayedSong: Song | null,
  recentHistory: Song[] = [],
  language = 'all',
  targetCount = 200
): Promise<SequentialCandidate[]> {
  if (!lastPlayedSong) return []

  const transitionScores = new Map<string, { song: Song; score: number }>()

  // 1. Calculate session transition frequencies if multiple recent songs exist
  if (recentHistory.length >= 2) {
    for (let i = 0; i < recentHistory.length - 1; i++) {
      const prev = recentHistory[i]
      const next = recentHistory[i + 1]
      // If the song matches the last played or shares primary artist
      const sharesArtist =
        isKnownArtistId(prev.artists?.primary?.[0]?.id) &&
        prev.artists?.primary?.[0]?.id === lastPlayedSong.artists?.primary?.[0]?.id

      if (prev.id === lastPlayedSong.id || sharesArtist) {
        const existing = transitionScores.get(next.id)
        if (existing) {
          existing.score += 2.0
        } else {
          transitionScores.set(next.id, { song: next, score: 1.5 })
        }
      }
    }
  }

  // 2. Query related tracks directly linked to the seed track
  const artistName = lastPlayedSong.artists?.primary?.[0]?.name
  const songName = lastPlayedSong.name
  const langSuffix = language && language !== 'all' ? ` ${language}` : ''

  const responses = await Promise.all([
    searchRelatedSongs(`${songName}${langSuffix}`, 50).catch(() => ({ results: [], total: 0 })),
    artistName
      ? searchSongs(`${artistName} songs${langSuffix}`, 1, 50).catch(() => ({ results: [], total: 0 }))
      : Promise.resolve({ results: [], total: 0 }),
  ])

  const externalTracks = filterFullSongs(responses.flatMap((r) => r.results))

  externalTracks.forEach((track, idx) => {
    if (track.id === lastPlayedSong.id) return // Don't recommend the exact same song

    const posWeight = 1.0 / (1.0 + idx * 0.05) // Rank decay from search
    const existing = transitionScores.get(track.id)
    if (existing) {
      existing.score += posWeight * 1.5
    } else {
      transitionScores.set(track.id, { song: track, score: posWeight })
    }
  })

  const entries = Array.from(transitionScores.values())
  if (!entries.length) return []

  const maxScore = Math.max(...entries.map((e) => e.score), 1)

  return entries
    .sort((a, b) => b.score - a.score)
    .slice(0, targetCount)
    .map((e) => ({
      trackId: e.song.id,
      song: e.song,
      sequentialScore: Math.min(1.0, e.score / maxScore),
    }))
}
