import type { Song, Album, Artist, Playlist, UserPlaylist } from '../../types'
import type { HybridSearchResponse, TopResult } from './types'
import { scoreTrackLexical } from './lexicalSearch'
import { searchSemanticCandidates } from './semanticSearch'
import { mergeSearchResults } from './searchMerger'
import { rankSearchResults } from './searchRanking'
import {
  searchSongs,
  searchRelatedSongs,
  searchAlbums,
  searchAlbumSongs,
  searchArtists,
  getArtistNames,
  filterFullSongs,
  preferLanguageSongs,
} from '../../api/saavn'
import { getArtworkUrl } from '../utils/artwork'
import { generateUserTasteVector } from '../recommendation/embeddings'
import { getRecentlyPlayed } from '../../services/recentlyPlayedService'
import { getLikedSongs } from '../../services/likedSongsService'
import { searchPlaylistsWithTracks } from './playlistSearch'
import { findRelatedSongs } from './relatedSongsEngine'
import { rankSongCandidates, deduplicateInFlightRequest, ensurePlayableCandidates } from './canonicalSongMatcher'

export interface HybridSearchOptions {
  query: string
  userId?: string | null
  language?: string
  limit?: number
}

function identifyTopResult(
  query: string,
  songs: Song[],
  artists: Artist[],
  albums: Album[],
  playlists: (Playlist | UserPlaylist)[],
  topSongScore = 0.5
): TopResult | null {
  const lowerQuery = query.trim().toLowerCase()
  if (!lowerQuery) return null

  // 1. Evaluate Artist candidate
  const topArtist = artists[0]
  let artistScore = 0
  if (topArtist) {
    const artistName = (topArtist.name || '').toLowerCase()
    if (artistName === lowerQuery) {
      artistScore = 0.98 // Exact artist match dominates
    } else if (artistName.startsWith(lowerQuery) || lowerQuery.startsWith(artistName)) {
      artistScore = 0.88
    } else if (artistName.includes(lowerQuery)) {
      artistScore = 0.72
    }
  }

  // 2. Evaluate Song candidate
  const topSong = songs[0]
  let songScore = 0
  if (topSong) {
    const songName = (topSong.name || '').toLowerCase()
    if (songName === lowerQuery) {
      songScore = 0.95
    } else if (songName.startsWith(lowerQuery)) {
      songScore = Math.max(topSongScore, 0.86)
    } else {
      songScore = Math.max(topSongScore, 0.65)
    }
  }

  // 3. Evaluate Album candidate
  const topAlbum = albums[0]
  let albumScore = 0
  if (topAlbum) {
    const albumName = (topAlbum.name || '').toLowerCase()
    if (albumName === lowerQuery) {
      albumScore = 0.92
    } else if (albumName.includes(lowerQuery)) {
      albumScore = 0.70
    }
  }

  // 4. Evaluate Playlist candidate
  const topPlaylist = playlists[0]
  let playlistScore = 0
  if (topPlaylist) {
    const playlistName = (topPlaylist.name || '').toLowerCase()
    if (playlistName === lowerQuery) {
      playlistScore = 0.85
    } else if (playlistName.includes(lowerQuery)) {
      playlistScore = 0.60
    }
  }

  // Pick winner based on highest confidence
  if (topArtist && artistScore > songScore && artistScore >= albumScore && artistScore >= playlistScore) {
    return {
      type: 'artist',
      id: topArtist.id,
      title: topArtist.name || '',
      subtitle: 'Artist',
      imageUrl: getArtworkUrl(topArtist.image, '500x500'),
      artist: topArtist,
      item: topArtist,
      relevanceScore: artistScore,
    }
  }

  if (topAlbum && albumScore > songScore && albumScore >= artistScore && albumScore >= playlistScore) {
    const rawAlbum = topAlbum as unknown as Record<string, unknown>
    const artistSubtitle = Array.isArray(topAlbum.artists?.primary)
      ? topAlbum.artists.primary.map((a) => (typeof a === 'string' ? a : a?.name || '')).filter(Boolean).join(', ')
      : typeof rawAlbum.artists === 'string'
      ? rawAlbum.artists
      : ''
    return {
      type: 'album',
      id: topAlbum.id,
      title: topAlbum.name || '',
      subtitle: artistSubtitle ? `Album • ${artistSubtitle}` : 'Album',
      imageUrl: getArtworkUrl(topAlbum.image, '500x500'),
      album: topAlbum,
      item: topAlbum,
      relevanceScore: albumScore,
    }
  }

  if (topPlaylist && playlistScore > songScore && playlistScore >= artistScore && playlistScore >= albumScore) {
    const trackCount = topPlaylist.songCount ? `${topPlaylist.songCount} songs` : 'Curated'
    const plImage =
      ('image' in topPlaylist ? getArtworkUrl(topPlaylist.image, '500x500') : '') ||
      (topPlaylist as UserPlaylist).cover_image ||
      ''
    return {
      type: 'playlist',
      id: topPlaylist.id,
      title: topPlaylist.name || '',
      subtitle: `Playlist • ${trackCount}`,
      imageUrl: plImage,
      playlist: topPlaylist,
      item: topPlaylist,
      relevanceScore: playlistScore,
    }
  }

  if (topSong) {
    return {
      type: 'song',
      id: topSong.id,
      title: topSong.name || '',
      subtitle: `Song • ${getArtistNames(topSong)}`,
      imageUrl: getArtworkUrl(topSong.image, '500x500'),
      song: topSong,
      item: topSong,
      relevanceScore: songScore,
    }
  }

  if (topArtist) {
    return {
      type: 'artist',
      id: topArtist.id,
      title: topArtist.name || '',
      subtitle: 'Artist',
      imageUrl: getArtworkUrl(topArtist.image, '500x500'),
      artist: topArtist,
      item: topArtist,
      relevanceScore: artistScore,
    }
  }

  return null
}

/**
 * Executes unified Hybrid Search (Lexical + Semantic + Personalized Re-ranking)
 * enhanced with multi-entity discovery (Artists, Albums, Playlists, Related Songs, Top Result).
 */
async function executeHybridSearchInternal(
  options: HybridSearchOptions
): Promise<HybridSearchResponse> {
  const startMs = Date.now()
  const { query, userId, language = 'all', limit = 20 } = options
  const trimmed = query.trim()

  if (!trimmed) {
    return {
      query: '',
      top_result: null,
      songs: [],
      artists: [],
      albums: [],
      playlists: [],
      related_songs: [],
      results: [],
      ranked: [],
      total: 0,
      metadata: {
        query,
        lexicalCandidates: 0,
        semanticCandidates: 0,
        totalMerged: 0,
        durationMs: 0,
      },
    }
  }

  // 1. Fetch catalog candidate pools, albums, and artists in parallel (Musify-style resilient category retrieval)
  const settledCategories = await Promise.allSettled([
    searchSongs(trimmed, 1, 24),
    searchRelatedSongs(trimmed, 16),
    searchAlbums(trimmed, 1, 12),
    searchAlbumSongs(trimmed, language, 20),
    searchArtists(trimmed, 1, 12),
  ])

  const songRes = settledCategories[0].status === 'fulfilled' ? settledCategories[0].value : { results: [], total: 0 }
  const relatedRes = settledCategories[1].status === 'fulfilled' ? settledCategories[1].value : { results: [], total: 0 }
  const albumRes = settledCategories[2].status === 'fulfilled' ? settledCategories[2].value : { results: [], total: 0 }
  const albumSongsRes = settledCategories[3].status === 'fulfilled' ? settledCategories[3].value : []
  const artistRes = settledCategories[4].status === 'fulfilled' ? settledCategories[4].value : { results: [], total: 0 }

  const primarySongs = filterFullSongs(songRes.results)
  const relatedSongs = filterFullSongs(relatedRes.results)
  const soundtrackSongs = filterFullSongs(albumSongsRes)
  const albums = albumRes.results || []
  const artists = artistRes.results || []

  // Combine and deduplicate candidates for hybrid ranking
  const combinedSongs = [...soundtrackSongs, ...primarySongs, ...relatedSongs]
  const uniqueCandidateMap = new Map<string, Song>()
  combinedSongs.forEach((s) => uniqueCandidateMap.set(s.id, s))
  const candidatePool = Array.from(uniqueCandidateMap.values())

  // 2. Lexical scoring
  const lexicalCandidates = candidatePool.map((song) => {
    const { lexicalScore, breakdown } = scoreTrackLexical(song, trimmed)
    return {
      trackId: song.id,
      song,
      lexicalScore,
      breakdown,
    }
  })

  // 3. Semantic scoring
  const semanticCandidates = searchSemanticCandidates(trimmed, candidatePool, 1000)

  // 4. Merge candidates
  const mergedCandidates = mergeSearchResults(lexicalCandidates, semanticCandidates)

  // 5. Build user taste vector if userId provided
  let userTasteVector: number[] | undefined
  if (userId) {
    try {
      const [recent, liked] = await Promise.all([
        getRecentlyPlayed(userId, 20).catch(() => []),
        getLikedSongs(userId).catch(() => []),
      ])
      const userTracks = [...liked, ...recent.map((r) => r.song).filter(Boolean)]
      if (userTracks.length > 0) {
        userTasteVector = generateUserTasteVector(userTracks)
      }
    } catch {
      // Fallback: neutral personalization
    }
  }

  // 6. Re-rank results with canonical originality preference
  const ranked = rankSearchResults(mergedCandidates, {
    userTasteVector,
    limit: Math.max(limit, 30),
    query: trimmed,
  })

  const rawSongs = ranked.map((r) => r.song)
  // Ensure canonical ranking order and deduplicate duplicate releases of the exact same recording
  const canonicalSongs = rankSongCandidates(rawSongs, trimmed, { language })
  // Verify and ensure every candidate has a valid playable audio stream
  const playableSongs = await ensurePlayableCandidates(canonicalSongs, Math.max(limit, 30))
  const topCanonicalSong = playableSongs[0]
  const languageFiltered = preferLanguageSongs(playableSongs, language)
  let songs = languageFiltered
  if (topCanonicalSong && (!languageFiltered[0] || languageFiltered[0].id !== topCanonicalSong.id)) {
    songs = [topCanonicalSong, ...languageFiltered.filter((s) => s.id !== topCanonicalSong.id)]
  }
  songs = songs.slice(0, limit)

  // 7. Playlist Discovery (metadata + track-matching) and Related Songs in parallel (Musify-style allSettled)
  const settledExtras = await Promise.allSettled([
    searchPlaylistsWithTracks({
      query: trimmed,
      userId,
      matchingSongs: songs.slice(0, 10),
      limit: 12,
    }),
    findRelatedSongs({
      referenceSong: songs[0] || null,
      query: trimmed,
      existingSongIds: new Set(songs.map((s) => s.id)),
      candidatePool,
      limit: 12,
    }),
  ])

  const playlists = settledExtras[0].status === 'fulfilled' ? settledExtras[0].value : []
  const relatedSongResults = settledExtras[1].status === 'fulfilled' ? settledExtras[1].value : []

  // 8. Top Result Identification
  const topResult = identifyTopResult(
    trimmed,
    songs,
    artists,
    albums,
    playlists,
    ranked[0]?.finalScore || 0.5
  )

  return {
    query: trimmed,
    top_result: topResult,
    songs,
    artists,
    albums,
    playlists,
    related_songs: relatedSongResults,
    results: songs, // Backward compatibility
    ranked,
    total: Math.max(songRes.total, songs.length),
    metadata: {
      query: trimmed,
      lexicalCandidates: lexicalCandidates.length,
      semanticCandidates: semanticCandidates.length,
      totalMerged: mergedCandidates.length,
      durationMs: Date.now() - startMs,
    },
  }
}

export async function executeHybridSearch(
  options: HybridSearchOptions
): Promise<HybridSearchResponse> {
  const query = (options.query || '').trim().toLowerCase()
  if (!query) {
    return executeHybridSearchInternal(options)
  }
  const key = `${query}::${options.language || 'all'}::${options.userId || 'anon'}::${options.limit || 20}`
  return deduplicateInFlightRequest(key, () => executeHybridSearchInternal(options))
}
