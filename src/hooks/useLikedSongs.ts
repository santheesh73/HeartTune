import { useCallback, useEffect, useState } from 'react'
import type { Song } from '../types'
import { getLikedSongs, likeSong, unlikeSong } from '../services/likedSongsService'
import { getErrorMessage, isOffline, isOfflineError } from '../services/serviceUtils'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'
import { useAuth } from './useAuth'

import { resizeArtworkUrl } from '../lib/utils/artwork'

const LAST_LIKED_SONGS_CACHE_KEY = 'hearttune-liked-songs:last'

function deduplicateLikedSongs(songs: Song[]): Song[] {
  if (!songs || !Array.isArray(songs)) return []
  const seen = new Set<string>()
  const result: Song[] = []
  for (const song of songs) {
    if (!song || !song.id) continue
    const key = String(song.id).trim()
    if (!seen.has(key)) {
      seen.add(key)
      result.push(song)
    }
  }
  return result
}

export function useLikedSongs() {
  const { user, isAuthenticated, authAvailable } = useAuth()
  const cacheKey = user ? `hearttune-liked-songs:${user.id}` : LAST_LIKED_SONGS_CACHE_KEY
  const [likedSongs, setLikedSongs] = useState<Song[]>(() => {
    if (typeof window === 'undefined') return []
    const key = user ? `hearttune-liked-songs:${user.id}` : LAST_LIKED_SONGS_CACHE_KEY
    const cached = readOfflineCache<Song[]>(key, readOfflineCache<Song[]>(LAST_LIKED_SONGS_CACHE_KEY, []))
    return deduplicateLikedSongs(cached)
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const sanitizeCachedSongs = useCallback((songs: Song[]) => {
    return deduplicateLikedSongs(songs || []).map((song) => ({
      ...song,
      image: (song.image || []).map((img) => ({
        ...img,
        url: resizeArtworkUrl(img.url, img.quality),
      })),
    }))
  }, [])

  const readCachedLikedSongs = useCallback(
    () => sanitizeCachedSongs(readOfflineCache<Song[]>(cacheKey, readOfflineCache<Song[]>(LAST_LIKED_SONGS_CACHE_KEY, []))),
    [cacheKey, sanitizeCachedSongs]
  )
  const persistLikedSongs = useCallback((songs: Song[]) => {
    const deduped = deduplicateLikedSongs(songs)
    writeOfflineCache(cacheKey, deduped)
    writeOfflineCache(LAST_LIKED_SONGS_CACHE_KEY, deduped)
  }, [cacheKey])

  const refreshLikedSongs = useCallback(async () => {
    if (!user) {
      if (isOffline()) {
        setLikedSongs(readCachedLikedSongs())
      } else {
        setLikedSongs([])
      }
      setError(null)
      return
    }

    setLoading(true)
    setError(null)

    if (!authAvailable || isOffline()) {
      setLikedSongs(readCachedLikedSongs())
      setLoading(false)
      return
    }

    try {
      const songs = await getLikedSongs(user.id)
      const deduped = deduplicateLikedSongs(songs)
      setLikedSongs(deduped)
      persistLikedSongs(deduped)
    } catch (nextError) {
      if (isOfflineError(nextError)) {
        setLikedSongs(readCachedLikedSongs())
        setError(null)
      } else {
        setError(getErrorMessage(nextError, 'Unable to load liked songs'))
      }
    } finally {
      setLoading(false)
    }
  }, [authAvailable, persistLikedSongs, readCachedLikedSongs, user])

  useEffect(() => {
    void refreshLikedSongs()
  }, [refreshLikedSongs])

  const isSongLiked = useCallback(
    (songId: string) => likedSongs.some((song) => song.id === songId),
    [likedSongs]
  )

  const like = useCallback(async (song: Song) => {
    if (!user || !isAuthenticated) {
      if (isOffline()) {
        const cached = readCachedLikedSongs()
        setLikedSongs(cached)
        setError('Liked songs can only be changed while online.')
        return { success: false, error: 'Liked songs can only be changed while online.' }
      }
      const message = 'Please sign in to like songs.'
      setError(message)
      return { success: false, error: message }
    }

    if (!authAvailable || isOffline()) {
      setLikedSongs((prev) => {
        const next = deduplicateLikedSongs([song, ...prev.filter((item) => item.id !== song.id)])
        persistLikedSongs(next)
        return next
      })
      setError(null)
      return { success: true, error: null }
    }

    try {
      await likeSong(user.id, song)
      setLikedSongs((prev) => {
        const next = deduplicateLikedSongs([song, ...prev.filter((item) => item.id !== song.id)])
        persistLikedSongs(next)
        return next
      })
      setError(null)
      return { success: true, error: null }
    } catch (nextError) {
      if (isOfflineError(nextError)) {
        const message = 'Liked songs can only be changed while online.'
        setError(message)
        return { success: false, error: message }
      }
      const message = getErrorMessage(nextError, 'Unable to like song')
      setError(message)
      return { success: false, error: message }
    }
  }, [authAvailable, isAuthenticated, persistLikedSongs, readCachedLikedSongs, user])

  const unlike = useCallback(async (songId: string) => {
    if (!user || !isAuthenticated) {
      if (isOffline()) {
        const cached = readCachedLikedSongs()
        setLikedSongs(cached)
        setError('Liked songs can only be changed while online.')
        return { success: false, error: 'Liked songs can only be changed while online.' }
      }
      const message = 'Please sign in to manage liked songs.'
      setError(message)
      return { success: false, error: message }
    }

    if (!authAvailable || isOffline()) {
      setLikedSongs((prev) => {
        const next = prev.filter((item) => item.id !== songId)
        persistLikedSongs(next)
        return next
      })
      setError(null)
      return { success: true, error: null }
    }

    try {
      await unlikeSong(user.id, songId)
      setLikedSongs((prev) => {
        const next = prev.filter((item) => item.id !== songId)
        persistLikedSongs(next)
        return next
      })
      setError(null)
      return { success: true, error: null }
    } catch (nextError) {
      if (isOfflineError(nextError)) {
        const message = 'Liked songs can only be changed while online.'
        setError(message)
        return { success: false, error: message }
      }
      const message = getErrorMessage(nextError, 'Unable to unlike song')
      setError(message)
      return { success: false, error: message }
    }
  }, [authAvailable, isAuthenticated, persistLikedSongs, readCachedLikedSongs, user])

  const toggleLikedSong = useCallback(async (song: Song) => {
    if (isSongLiked(song.id)) return unlike(song.id)
    return like(song)
  }, [isSongLiked, like, unlike])

  return {
    likedSongs,
    loading,
    error,
    refreshLikedSongs,
    likeSong: like,
    unlikeSong: unlike,
    toggleLikedSong,
    isSongLiked,
  }
}
