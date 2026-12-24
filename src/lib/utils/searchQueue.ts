import type { Song, Artist } from '../../types'
import {
  getAlbum,
  getArtistSongs,
  searchAlbumSongs,
  searchRelatedSongs,
  searchSongs,
  filterFullSongs,
} from '../../api/saavn'
import { areSongsDuplicate } from './queueDeduplication'
import { isKnownArtistId } from '../../utils/artistId'

/**
 * Normalizes a song title to extract its core keywords, stripping remix/version tags,
 * parentheticals, and bracketed metadata.
 */
export function normalizeTitleKeyword(title: string): string {
  if (!title) return ''
  return title
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ') // remove parentheses e.g. (From "Beast"), (Remix), (Lofi)
    .replace(/\[.*?\]/g, ' ') // remove brackets e.g. [Remix]
    .replace(/\{.*?\}/g, ' ')
    .replace(
      /\b(remix|lofi|lo-fi|flip|cover|acoustic|instrumental|reprise|slowed|reverb|version|extended|mix|mashup|8d|trending|status|female|male|duet|bgm|ost|theme|original motion picture soundtrack|soundtrack)\b/gi,
      ' '
    )
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Determines if two song titles represent the same song or a remix/cover/keyword duplicate.
 */
export function isSameTitleOrKeyword(referenceTitle: string, candidateTitle: string): boolean {
  if (!referenceTitle || !candidateTitle) return false

  const refClean = normalizeTitleKeyword(referenceTitle)
  const candClean = normalizeTitleKeyword(candidateTitle)

  if (!refClean || !candClean) return false

  // Exact normalized match
  if (refClean === candClean) return true

  // Direct substring inclusion for titles with sufficient length
  if (refClean.length >= 4 && candClean.includes(refClean)) return true
  if (candClean.length >= 4 && refClean.includes(candClean)) return true

  // Token overlap check
  const refTokens = refClean.split(' ').filter((t) => t.length > 2)
  const candTokens = candClean.split(' ').filter((t) => t.length > 2)

  if (refTokens.length > 0 && candTokens.length > 0) {
    const matchingTokens = refTokens.filter((t) => candTokens.includes(t))
    const minTokens = Math.min(refTokens.length, candTokens.length)
    if (matchingTokens.length / minTokens >= 0.7) {
      return true
    }
  }

  // Check if raw candidate name starts with or distinctly features the reference core keyword
  const rawCandLower = candidateTitle.toLowerCase()
  if (refClean.length >= 4 && rawCandLower.includes(refClean)) {
    return true
  }

  return false
}

/**
 * Checks whether candidateSong is the same song or a keyword/title duplicate of refSong.
 */
export function isSameSongOrKeyword(
  refSong: Song | null | undefined,
  candidateSong: Song | null | undefined
): boolean {
  if (!refSong || !candidateSong) return false
  if (refSong.id === candidateSong.id) return true
  return isSameTitleOrKeyword(refSong.name, candidateSong.name)
}

/**
 * Filters out any songs that share the same name or keyword variation as referenceSong.
 */
export function filterOutSameKeywordSongs(referenceSong: Song, songs: Song[]): Song[] {
  if (!referenceSong || !Array.isArray(songs)) return []
  return songs.filter((candidate) => candidate && !isSameSongOrKeyword(referenceSong, candidate))
}

/**
 * Builds a high-quality contextual queue for a song selected from search:
 * 1. The selected song is always at index 0.
 * 2. Next tracks are pulled from the SAME MOVIE / ALBUM (excluding tracks matching the song title/keyword).
 * 3. Next tracks are pulled from the SAME PRIMARY ARTIST (excluding tracks matching the song title/keyword).
 * 4. Fallback candidates from the search results that are NOT same-keyword duplicates.
 */
export async function buildContextualQueueForSearchSong(
  selectedSong: Song,
  candidatePool: Song[] = []
): Promise<Song[]> {
  if (!selectedSong) return []

  const collectedTracks: Song[] = []
  const seenIds = new Set<string>([selectedSong.id])

  const addUnique = (songs: Song[]) => {
    for (const s of songs) {
      if (!s || !s.id || seenIds.has(s.id)) continue
      if (areSongsDuplicate(selectedSong, s) || isSameSongOrKeyword(selectedSong, s)) continue
      if (collectedTracks.some((existing) => areSongsDuplicate(existing, s))) continue
      seenIds.add(s.id)
      collectedTracks.push(s)
    }
  }

  // 1. Gather other songs from the SAME MOVIE / ALBUM
  try {
    if (selectedSong.album?.id) {
      const albumData = await getAlbum(selectedSong.album.id)
      if (albumData?.songs && Array.isArray(albumData.songs)) {
        const movieSongs = filterFullSongs(albumData.songs)
        addUnique(movieSongs)
      }
    }

    // If album had no other songs or album.id was missing, try searching album soundtrack songs
    if (collectedTracks.length === 0 && selectedSong.album?.name) {
      const albumTitle = selectedSong.album.name.trim()
      if (albumTitle && !isSameTitleOrKeyword(selectedSong.name, albumTitle)) {
        const soundtrackSongs = await searchAlbumSongs(
          albumTitle,
          selectedSong.language || 'all',
          16
        )
        addUnique(filterFullSongs(soundtrackSongs))
      }
    }
  } catch (err) {
    console.warn('Unable to fetch album songs for search queue:', err)
  }

  // 2. Gather top songs from the SAME PRIMARY ARTIST
  const primaryArtist = selectedSong.artists?.primary?.[0]
  const artistName = typeof primaryArtist === 'string' ? primaryArtist : primaryArtist?.name
  const artistId = typeof primaryArtist === 'object' ? primaryArtist?.id : undefined

  if (artistName) {
    try {
      let artistTracks: Song[] = []
      if (isKnownArtistId(artistId)) {
        const res = await getArtistSongs(artistId, 1, 20)
        if (res?.songs && Array.isArray(res.songs)) {
          artistTracks = filterFullSongs(res.songs)
        }
      }

      if (artistTracks.length === 0) {
        const res = await searchRelatedSongs(artistName, 20)
        if (res?.results && Array.isArray(res.results)) {
          artistTracks = filterFullSongs(res.results)
        }
      }

      if (artistTracks.length === 0) {
        const res = await searchSongs(artistName, 1, 20)
        if (res?.results && Array.isArray(res.results)) {
          artistTracks = filterFullSongs(res.results)
        }
      }

      addUnique(artistTracks)
    } catch (err) {
      console.warn('Unable to fetch artist songs for search queue:', err)
    }
  }

  // 3. Complement with filtered candidates from initial search results
  if (candidatePool.length > 0) {
    // Sort pool to prioritize same album / same artist
    const targetAlbum = selectedSong.album?.name?.toLowerCase()
    const targetArtist = artistName?.toLowerCase()

    const sortedPool = [...candidatePool].sort((a, b) => {
      const aAlbum = targetAlbum && a.album?.name?.toLowerCase() === targetAlbum ? 1 : 0
      const bAlbum = targetAlbum && b.album?.name?.toLowerCase() === targetAlbum ? 1 : 0
      if (aAlbum !== bAlbum) return bAlbum - aAlbum

      const aArtist =
        targetArtist &&
        a.artists?.primary?.some(
          (art: Artist | string) =>
            (typeof art === 'string' ? art : art?.name || '').toLowerCase() === targetArtist
        )
          ? 1
          : 0
      const bArtist =
        targetArtist &&
        b.artists?.primary?.some(
          (art: Artist | string) =>
            (typeof art === 'string' ? art : art?.name || '').toLowerCase() === targetArtist
        )
          ? 1
          : 0
      return bArtist - aArtist
    })

    addUnique(sortedPool)
  }

  return [selectedSong, ...collectedTracks]
}
