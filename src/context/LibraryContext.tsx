import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Song } from '../types'
import { getPlayableAudioUrl } from '../api/saavn'
import { useAuth } from '../hooks/useAuth'
import { useLikedSongs } from '../hooks/useLikedSongs'
import { getDownloads, removeDownloadMetadata, saveDownloadMetadata } from '../services/downloadService'
import { getErrorMessage, isOffline, isOfflineError } from '../services/serviceUtils'
import { getAllDownloads, getDownload, removeDownload, saveDownload } from '../utils/downloads'
import type { Album, UserPlaylist } from '../types'
import { getUserPlaylists } from '../services/playlistService'
import { getLikedAlbums, addLikedAlbum, removeLikedAlbum } from '../services/likedAlbumsService'
import { getArtworkUrl, FALLBACK_ARTWORK_URL, mirrorArtworkUrl, resizeArtworkUrl } from '../lib/utils/artwork'
import { getLyrics, type LyricsData } from '../api/lyrics'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'

interface LibraryContextType {
  likedSongs: Song[]
  likedSongsLoading: boolean
  likedSongsError: string | null
  downloadedIds: Set<string>
  downloadingIds: Set<string>
  downloadCount: number
  downloadMetadataError: string | null
  isLiked: (id: string) => boolean
  toggleLike: (song: Song) => Promise<boolean>
  isDownloaded: (id: string) => boolean
  downloadSong: (song: Song) => Promise<void>
  removeDownloaded: (id: string) => Promise<void>
  refreshDownloads: () => Promise<void>
  getLocalUrl: (id: string) => Promise<string | null>
  playlists: UserPlaylist[]
  refreshPlaylists: () => Promise<void>
  likedAlbums: Album[]
  isAlbumLiked: (id: string) => boolean
  toggleLikedAlbum: (album: Album) => Promise<boolean>
}

const LibraryContext = createContext<LibraryContextType | null>(null)

export function LibraryProvider({ children }: { children: ReactNode }) {
  const { user, isAuthenticated } = useAuth()
  const {
    likedSongs,
    loading: likedSongsLoading,
    error: likedSongsError,
    toggleLikedSong,
    isSongLiked,
  } = useLikedSongs()

  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set())
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set())
  const [downloadCount, setDownloadCount] = useState(0)
  const [downloadMetadataError, setDownloadMetadataError] = useState<string | null>(null)
  const blobCache = useRef<Map<string, string>>(new Map())
  const [playlists, setPlaylists] = useState<UserPlaylist[]>([])
  const [likedAlbums, setLikedAlbums] = useState<Album[]>([])

  const refreshDownloads = useCallback(async () => {
    try {
      const entries = await getAllDownloads()
      setDownloadedIds(new Set(entries.map((entry) => entry.id)))
      setDownloadCount(entries.length)

      if (!user) {
        setDownloadMetadataError(null)
        return
      }

      if (isOffline()) {
        setDownloadMetadataError(null)
        return
      }

      const metadata = await getDownloads(user.id)
      setDownloadCount(Math.max(entries.length, metadata.length))
      setDownloadMetadataError(null)
    } catch (error) {
      if (isOfflineError(error)) {
        setDownloadMetadataError(null)
      } else {
        setDownloadMetadataError(getErrorMessage(error, 'Unable to load download metadata'))
      }
    }
  }, [user])

  useEffect(() => {
    void refreshDownloads()
  }, [refreshDownloads])

  const refreshPlaylists = useCallback(async () => {
    if (!user) {
      setPlaylists([])
      return
    }
    try {
      const data = await getUserPlaylists(user.id)
      setPlaylists(data)
    } catch (err) {
      console.warn('Failed to refresh playlists', err)
    }
  }, [user])

  const refreshLikedAlbums = useCallback(async () => {
    if (!user) {
      setLikedAlbums([])
      return
    }
    const cacheKey = `hearttune_liked_albums:${user.id}`
    if (isOffline()) {
      setLikedAlbums(readOfflineCache<Album[]>(cacheKey, []))
      return
    }
    try {
      const data = await getLikedAlbums(user.id)
      setLikedAlbums(data)
      writeOfflineCache(cacheKey, data)
    } catch (err) {
      console.warn('Failed to refresh liked albums', err)
      setLikedAlbums(readOfflineCache<Album[]>(cacheKey, []))
    }
  }, [user])

  useEffect(() => {
    void refreshPlaylists()
    void refreshLikedAlbums()
  }, [refreshPlaylists, refreshLikedAlbums])

  const isAlbumLiked = useCallback(
    (id: string) => {
      return likedAlbums.some((a) => a.id === id)
    },
    [likedAlbums]
  )

  const toggleLikedAlbum = useCallback(
    async (album: Album) => {
      if (!user) {
        window.alert('Please sign in to like albums.')
        return false
      }
      try {
        const isCurrentlyLiked = isAlbumLiked(album.id)
        if (isCurrentlyLiked) {
          await removeLikedAlbum(user.id, album.id)
        } else {
          await addLikedAlbum(user.id, album)
        }
        await refreshLikedAlbums()
        return !isCurrentlyLiked
      } catch {
        return false
      }
    },
    [user, isAlbumLiked, refreshLikedAlbums]
  )

  const toggleLike = useCallback(async (song: Song) => {
    if (!isAuthenticated) {
      window.alert('Please sign in to like songs.')
      return false
    }

    const result = await toggleLikedSong(song)
    if (result && 'error' in result && result.error) {
      window.alert(result.error)
      return false
    }
    return true
  }, [isAuthenticated, toggleLikedSong])

  const downloadSong = useCallback(async (song: Song) => {
    if (downloadingIds.has(song.id) || downloadedIds.has(song.id)) return

    setDownloadingIds((prev) => new Set(prev).add(song.id))

    try {
      const { url, song: resolved } = await getPlayableAudioUrl(song)
      const response = await fetch(url)
      if (!response.ok) {
        throw new Error(`Failed to fetch audio stream: HTTP ${response.status}`)
      }
      const blob = await response.blob()
      if (!blob || blob.size === 0) {
        throw new Error('Downloaded audio stream is empty')
      }

      // Fetch artwork and lyrics
      const artworkUrl = getArtworkUrl(resolved.image, '500x500')
      let artworkBlob: Blob | undefined
      if (artworkUrl && artworkUrl !== FALLBACK_ARTWORK_URL) {
        const fetchUrls = [
          artworkUrl,
          mirrorArtworkUrl(artworkUrl, '500x500'),
          `/api/artwork?url=${encodeURIComponent(artworkUrl)}`,
        ].filter(Boolean)

        for (const candidate of fetchUrls) {
          try {
            const artRes = await fetch(candidate)
            if (artRes.ok) {
              const b = await artRes.blob()
              if (b && b.size > 0) {
                artworkBlob = b
                try {
                  const imgCache = await window.caches.open('hearttune-images-v3')
                  const cachedUrls = new Set([artworkUrl, candidate])
                  for (const s of ['500x500', '150x150', '50x50']) {
                    const r = resizeArtworkUrl(artworkUrl, s)
                    if (r) cachedUrls.add(r)
                  }
                  for (const cUrl of cachedUrls) {
                    await imgCache.put(cUrl, new Response(artworkBlob.slice(), {
                      headers: { 'Content-Type': artworkBlob.type || 'image/jpeg' }
                    }))
                  }
                } catch (err) {
                  console.warn('Failed to cache artwork in window caches', err)
                }
                break
              }
            }
          } catch (err) {
            console.warn('Failed to fetch artwork blob candidate during download', candidate, err)
          }
        }
      }

      let lyrics: LyricsData | null = null
      const artistName = resolved.artists?.primary?.[0]?.name || ''
      if (artistName) {
        try {
          lyrics = await getLyrics(resolved.name, artistName)
        } catch (err) {
          console.warn('Failed to fetch lyrics during download', err)
        }
      }

      await saveDownload(resolved, blob, artworkBlob, lyrics)
      blobCache.current.set(song.id, URL.createObjectURL(blob))
      setDownloadedIds((prev) => new Set(prev).add(song.id))

      if (user) {
        try {
          await saveDownloadMetadata(user.id, resolved)
          setDownloadMetadataError(null)
        } catch (error) {
          if (isOfflineError(error)) {
            setDownloadMetadataError(null)
          } else {
            setDownloadMetadataError(getErrorMessage(error, 'Unable to save download metadata'))
          }
        }
      }
    } finally {
      setDownloadingIds((prev) => {
        const next = new Set(prev)
        next.delete(song.id)
        return next
      })
      await refreshDownloads()
    }
  }, [downloadedIds, downloadingIds, refreshDownloads, user])

  const removeDownloaded = useCallback(async (id: string) => {
    await removeDownload(id)

    const cached = blobCache.current.get(id)
    if (cached) {
      URL.revokeObjectURL(cached)
      blobCache.current.delete(id)
    }

    setDownloadedIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })

    if (user) {
      try {
        await removeDownloadMetadata(user.id, id)
        setDownloadMetadataError(null)
      } catch (error) {
        if (isOfflineError(error)) {
          setDownloadMetadataError(null)
        } else {
          setDownloadMetadataError(getErrorMessage(error, 'Unable to remove download metadata'))
        }
      }
    }

    await refreshDownloads()
  }, [refreshDownloads, user])

  const getLocalUrl = useCallback(async (id: string) => {
    if (blobCache.current.has(id)) return blobCache.current.get(id) || null

    const entry = await getDownload(id)
    if (!entry || !entry.blob || entry.blob.size === 0) return null

    const url = URL.createObjectURL(entry.blob)
    blobCache.current.set(id, url)
    return url
  }, [])

  const value = useMemo(
    () => ({
      likedSongs,
      likedSongsLoading,
      likedSongsError,
      downloadedIds,
      downloadingIds,
      downloadCount,
      downloadMetadataError,
      isLiked: (id: string) => isSongLiked(id),
      toggleLike,
      playlists,
      refreshPlaylists,
      likedAlbums,
      isAlbumLiked,
      toggleLikedAlbum,
      isDownloaded: (id: string) => downloadedIds.has(id),
      downloadSong,
      removeDownloaded,
      refreshDownloads,
      getLocalUrl,
    }),
    [
      downloadCount,
      downloadMetadataError,
      downloadedIds,
      downloadingIds,
      likedSongs,
      likedSongsError,
      likedSongsLoading,
      isSongLiked,
      downloadSong,
      getLocalUrl,
      playlists,
      refreshPlaylists,
      likedAlbums,
      isAlbumLiked,
      toggleLikedAlbum,
      refreshDownloads,
      removeDownloaded,
      toggleLike,
    ]
  )

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
}

export function useLibrary() {
  const ctx = useContext(LibraryContext)
  if (!ctx) throw new Error('useLibrary must be used within LibraryProvider')
  return ctx
}
