import type { Song } from '../../types'
import {
  getCanonicalSongKey,
  getLeadSongKey,
  normalizeSongTitle,
  normalizeArtistName,
} from '../recommendation/deduplication/songIdentity'
import { isSameTitleOrKeyword } from './searchQueue'

export interface DeduplicateQueueOptions {
  keepIndex?: number
  allowUserAddedDuplicates?: boolean
}

/**
 * Extracts the primary artist name from a song safely.
 */
export function getPrimaryArtistName(song: Song | null | undefined): string {
  if (!song) return ''
  const primary = song.artists?.primary?.[0]
  if (!primary) {
    const all = song.artists?.all?.[0]
    if (!all) return ''
    return typeof all === 'string' ? all : all.name || ''
  }
  return typeof primary === 'string' ? primary : primary.name || ''
}

/**
 * Collects all normalized artist names and tokens across primary, all, featured,
 * singers, music director, and artist fields to handle artist order permutations.
 */
export function getAllArtistTokens(song: Song | null | undefined): string[] {
  if (!song) return []
  const tokens = new Set<string>()

  const add = (name: unknown) => {
    if (typeof name === 'string' && name.trim()) {
      const parts = name.split(/[,/&;|]/).map((p) => p.trim()).filter(Boolean)
      for (const p of parts) {
        const norm = normalizeArtistName(p)
        if (norm && norm !== 'unknown') {
          tokens.add(norm)
        }
      }
    }
  }

  if (Array.isArray(song.artists?.primary)) {
    for (const a of song.artists.primary) {
      if (typeof a === 'string') add(a)
      else if (a && typeof a.name === 'string') add(a.name)
    }
  }

  if (Array.isArray(song.artists?.all)) {
    for (const a of song.artists.all) {
      if (typeof a === 'string') add(a)
      else if (a && typeof a.name === 'string') add(a.name)
    }
  }

  const raw = song as unknown as Record<string, unknown>
  const rawArtists = raw?.artists as Record<string, unknown> | undefined
  if (Array.isArray(rawArtists?.featured)) {
    for (const a of rawArtists.featured as unknown[]) {
      if (typeof a === 'string') add(a)
      else if (a && typeof (a as { name?: string }).name === 'string') add((a as { name: string }).name)
    }
  }
  if (typeof raw?.singers === 'string') add(raw.singers)
  if (typeof raw?.music === 'string') add(raw.music)
  if (typeof raw?.artist === 'string') add(raw.artist)
  if (typeof raw?.subtitle === 'string') add(raw.subtitle)

  return Array.from(tokens)
}

/**
 * Checks whether two songs share at least one contributing artist.
 */
export function haveOverlappingArtists(songA: Song, songB: Song): boolean {
  const artistsA = getAllArtistTokens(songA)
  const artistsB = getAllArtistTokens(songB)

  if (artistsA.length === 0 || artistsB.length === 0) {
    return false
  }

  for (const a of artistsA) {
    for (const b of artistsB) {
      if (a === b) return true
      if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return true
    }
  }

  return false
}

/**
 * Extracts movie or soundtrack tag from a title if present, e.g. (From "Imaikkaa Nodigal")
 */
export function extractMovieTag(title: string): string {
  if (!title) return ''
  const match = title.match(/\((?:from|in)\s+["']?([^"')]+)["']?\)/i) ||
                title.match(/\[(?:from|in)\s+["']?([^"'\]]+)["']?\]/i) ||
                title.match(/\s*[-–—]\s*(?:from|in)\s+["']?([^"'\-–—]+)["']?$/i)
  if (match && match[1]) {
    return normalizeSongTitle(match[1])
  }
  return ''
}

/**
 * Determines whether two songs are the exact same track or duplicate versions of each other.
 * 
 * Rules:
 * 1. Direct ID match -> duplicate.
 * 2. Canonical song key match (normalized title + primary artists sorted) -> duplicate.
 * 3. Lead song key match (normalized title + lead artist) -> duplicate.
 * 4. Movie context match: same normalized title + same soundtrack/movie -> duplicate.
 * 5. Multi-artist overlap: same normalized title + any shared artist -> duplicate.
 * 6. Keyword similarity + shared artist or album -> duplicate.
 * 7. Identical raw title + matching duration (within 4 seconds) -> duplicate.
 * 8. Genuinely different songs sharing a common generic title by DIFFERENT artists
 *    (e.g., "Stay" by Justin Bieber vs. "Stay" by Rihanna) are preserved as distinct.
 */
export function areSongsDuplicate(
  songA: Song | null | undefined,
  songB: Song | null | undefined
): boolean {
  if (!songA || !songB) return false
  if (songA === songB) return true

  // 1. Direct ID match
  if (songA.id && songB.id && songA.id === songB.id) {
    return true
  }

  // 2. Canonical song key match (e.g. "arabic kuthu::anirudhtravichander")
  const canA = getCanonicalSongKey(songA)
  const canB = getCanonicalSongKey(songB)
  if (canA && canB && canA === canB) {
    return true
  }

  // 3. Lead song key match
  const leadA = getLeadSongKey(songA)
  const leadB = getLeadSongKey(songB)
  if (leadA && leadB && leadA === leadB) {
    return true
  }

  const titleA = songA.name || ''
  const titleB = songB.name || ''
  const normTitleA = normalizeSongTitle(titleA)
  const normTitleB = normalizeSongTitle(titleB)

  const exactNormalizedTitleMatch = Boolean(normTitleA && normTitleB && normTitleA === normTitleB)
  const titleKeywordMatch = exactNormalizedTitleMatch || isSameTitleOrKeyword(titleA, titleB)

  // 4. Normalized title keyword similarity + artist/album/movie correlation checks
  if (titleKeywordMatch) {
    // A. Movie / soundtrack context: if both specify the same movie, they are the exact same track
    const movieA = extractMovieTag(titleA)
    const movieB = extractMovieTag(titleB)
    if (movieA && movieB && movieA === movieB) {
      return true
    }

    // B. Multi-artist overlap: handles cases where artist order is permuted in JioSaavn
    // e.g. "Hiphop Tamizha, Raghu Dixit" vs "Raghu Dixit, Hiphop Tamizha"
    if (haveOverlappingArtists(songA, songB)) {
      return true
    }

    // C. Album match
    const albumA = songA.album?.name ? normalizeSongTitle(songA.album.name) : ''
    const albumB = songB.album?.name ? normalizeSongTitle(songB.album.name) : ''
    if (albumA && albumB && albumA === albumB) {
      return true
    }

    // D. Identical raw title (case-insensitive) with matching duration (within 4 seconds)
    const rawA = titleA.trim().toLowerCase()
    const rawB = titleB.trim().toLowerCase()
    const durA = Number(songA.duration) || 0
    const durB = Number(songB.duration) || 0
    if (rawA === rawB && durA > 0 && durB > 0 && Math.abs(durA - durB) <= 4) {
      return true
    }

    // E. Specific multi-word title match when neither track has conflicting known artists
    const artistTokensA = getAllArtistTokens(songA)
    const artistTokensB = getAllArtistTokens(songB)
    if (exactNormalizedTitleMatch && normTitleA.length >= 8 && normTitleA.includes(' ')) {
      if (artistTokensA.length === 0 || artistTokensB.length === 0) {
        return true
      }
    }
  }

  return false
}

/**
 * Checks if a candidate song is already present in a queue.
 */
export function isSongInQueue(candidate: Song, queue: Song[]): boolean {
  if (!candidate || !Array.isArray(queue) || queue.length === 0) return false
  return queue.some((item) => areSongsDuplicate(candidate, item))
}

/**
 * Deduplicates an array of songs for the player queue.
 * 
 * Guarantees:
 * - Each song in the returned queue is unique.
 * - If `keepIndex` is specified, the item at `keepIndex` is retained and its new index returned.
 * - If `allowUserAddedDuplicates` is true, songs explicitly added by the user (`_userAdded: true`)
 *   are preserved even if they duplicate a previously played/queued song.
 */
export function deduplicateSongList(
  songs: Song[],
  options: DeduplicateQueueOptions = {}
): { queue: Song[]; newIndex: number } {
  if (!Array.isArray(songs) || songs.length === 0) {
    return { queue: [], newIndex: 0 }
  }

  const { keepIndex, allowUserAddedDuplicates = true } = options
  const targetSong = keepIndex !== undefined && keepIndex >= 0 && keepIndex < songs.length
    ? songs[keepIndex]
    : null

  const result: Song[] = []
  let resolvedNewIndex = 0

  for (let i = 0; i < songs.length; i++) {
    const item = songs[i]
    if (!item) continue

    const isTarget = targetSong !== null && i === keepIndex

    // If item was explicitly added by the user, and user-added duplicates are allowed, keep it
    if (allowUserAddedDuplicates && item._userAdded && !isTarget) {
      result.push(item)
      continue
    }

    // Check if this item is a duplicate of any item already accepted into result
    const duplicateIndex = result.findIndex((existing) => areSongsDuplicate(existing, item))

    if (duplicateIndex === -1) {
      // Not a duplicate yet, add to result
      if (isTarget) {
        resolvedNewIndex = result.length
      }
      result.push(item)
    } else {
      // If this item is the target song, replace the earlier duplicate with this target song
      // to preserve the target's position and metadata
      if (isTarget) {
        result[duplicateIndex] = item
        resolvedNewIndex = duplicateIndex
      }
    }
  }

  return {
    queue: result,
    newIndex: Math.max(0, Math.min(resolvedNewIndex, result.length - 1)),
  }
}

/**
 * Filters a pool of recommendation candidates so that:
 * 1. None duplicate any song currently in `existingQueue`.
 * 2. None duplicate any other candidate earlier in the `candidates` batch.
 */
export function filterUniqueCandidates(candidates: Song[], existingQueue: Song[] = []): Song[] {
  if (!Array.isArray(candidates) || candidates.length === 0) return []

  const accepted: Song[] = []

  for (const candidate of candidates) {
    if (!candidate || !candidate.id) continue

    // Check against existing queue
    if (existingQueue.some((q) => areSongsDuplicate(q, candidate))) {
      continue
    }

    // Check against already accepted candidates in this batch
    if (accepted.some((a) => areSongsDuplicate(a, candidate))) {
      continue
    }

    accepted.push(candidate)
  }

  return accepted
}
