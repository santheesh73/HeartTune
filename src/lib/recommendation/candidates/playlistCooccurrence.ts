import type { Song, UserPlaylist } from '../../../types'
import { searchSongs, filterFullSongs } from '../../../api/saavn'

export interface PlaylistCooccurrenceCandidate {
  trackId: string
  song: Song
  playlistScore: number
}

/**
 * Generates playlist co-occurrence candidates using the user's liked tracks and playlists.
 * Computes co-occurrence frequency of tracks sharing playlists or matching liked track clusters.
 * Target: Top 500 candidates.
 */
export async function getPlaylistCooccurrenceCandidates(
  likedSongs: Song[],
  playlists: UserPlaylist[],
  language = 'all',
  targetCount = 500
): Promise<PlaylistCooccurrenceCandidate[]> {
  const cooccurrenceScores = new Map<string, { song: Song; score: number }>()

  // 1. Analyze user playlists
  playlists.forEach((pl) => {
    const songs = pl.songs || []
    if (!songs.length) return
    const boost = 1.0 / Math.max(1, songs.length)
    songs.forEach((s) => {
      const existing = cooccurrenceScores.get(s.id)
      if (existing) {
        existing.score += boost * 2.0
      } else {
        cooccurrenceScores.set(s.id, { song: s, score: boost * 2.0 })
      }
    })
  })

  // 2. Sample liked songs to discover external co-occurring playlist collections
  const likedSeeds = likedSongs.slice(0, 10)
  const albumSeeds = Array.from(
    new Set(likedSeeds.map((s) => s.album?.name).filter(Boolean) as string[])
  ).slice(0, 5)

  const queries = albumSeeds.map(
    (alb) => `${alb} playlist ${language === 'all' ? '' : language}`.trim()
  )

  const responses = await Promise.all(
    queries.map((q) => searchSongs(q, 1, 40).catch(() => ({ results: [], total: 0 })))
  )

  const externalSongs = filterFullSongs(responses.flatMap((r) => r.results))

  externalSongs.forEach((song) => {
    const isLiked = likedSongs.some((l) => l.id === song.id)
    if (isLiked) return // Skip direct matches

    const existing = cooccurrenceScores.get(song.id)
    if (existing) {
      existing.score += 1.5
    } else {
      cooccurrenceScores.set(song.id, { song, score: 1.0 })
    }
  })

  // Normalize scores to [0, 1]
  const entries = Array.from(cooccurrenceScores.values())
  if (!entries.length) return []

  const maxScore = Math.max(...entries.map((e) => e.score), 1)

  return entries
    .sort((a, b) => b.score - a.score)
    .slice(0, targetCount)
    .map((e) => ({
      trackId: e.song.id,
      song: e.song,
      playlistScore: Math.min(1, e.score / maxScore),
    }))
}
