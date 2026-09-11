import type { Song } from '../../../types'
import { searchSongs, filterFullSongs } from '../../../api/saavn'

export interface TrendingPopularityCandidate {
  trackId: string
  song: Song
  popularityScore: number
}

/**
 * Calculates time-decayed popularity score.
 * playCount * exp(-lambda * delta_days)
 */
export function calculateDecayedPopularity(
  song: Song,
  halfLifeDays = 14
): number {
  const currentYear = new Date().getFullYear()
  const releaseYear = parseInt(song.year || `${currentYear}`, 10) || currentYear
  const deltaYears = Math.max(0, currentYear - releaseYear)
  const estimatedDaysOld = deltaYears * 365.25

  // Half-life decay constant lambda = ln(2) / halfLifeDays
  const lambda = 0.693 / halfLifeDays
  // Dampen age impact for streaming hits
  const effectiveAge = Math.min(estimatedDaysOld, 365 * 2)
  const timeDecay = Math.exp(-lambda * (effectiveAge / 30))

  const rawPlays = song.playCount || 100000
  const normalizedPlays = Math.log10(rawPlays + 10) / 9 // Log scale up to 1B plays -> [0, 1]

  return Math.max(0.05, Math.min(1.0, normalizedPlays * timeDecay))
}

/**
 * Generates time-decayed trending & popularity candidates.
 * Examines short-term (7d) and mid-term (30d) momentum.
 * Target: Top 300 candidates.
 */
export async function getTrendingPopularityCandidates(
  language = 'all',
  targetCount = 300
): Promise<TrendingPopularityCandidate[]> {
  const queries = [
    `top ${language === 'all' ? 'hits' : language + ' hits'}`,
    `trending ${language === 'all' ? 'songs' : language + ' songs'}`,
    `latest ${language === 'all' ? 'viral' : language + ' viral'}`,
    `billboard ${language === 'all' ? 'top' : language}`,
  ]

  const responses = await Promise.all(
    queries.map((q) => searchSongs(q, 1, 50).catch(() => ({ results: [], total: 0 })))
  )

  const songs = filterFullSongs(responses.flatMap((r) => r.results))
  const uniquePool = Array.from(new Map(songs.map((s) => [s.id, s])).values())

  const scored = uniquePool.map((song) => {
    // 7-day half life decay for viral/trending
    const score7d = calculateDecayedPopularity(song, 7)
    // 30-day half life decay for sustained popular tracks
    const score30d = calculateDecayedPopularity(song, 30)
    // Blend: 60% 7-day, 40% 30-day
    const popularityScore = 0.6 * score7d + 0.4 * score30d

    return {
      trackId: song.id,
      song,
      popularityScore,
    }
  })

  return scored
    .sort((a, b) => b.popularityScore - a.popularityScore)
    .slice(0, targetCount)
}
