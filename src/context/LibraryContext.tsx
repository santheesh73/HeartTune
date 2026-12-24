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
import { lyricsService } from '../services/lyrics'
import type { LyricsData } from '../api/lyrics'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'
import { showToast } from '../utils/toast'
import {
  type DownloadDestination,
  getLocalDownloadRecords,
  saveLocalDownloadRecord,
  removeLocalDownloadRecord,
  determineAudioExtension,
  generateLocalDownloadFilename,
  saveAudioBlobToDevice,
} from '../services/downloadManager'

export type DownloadPackageType = 'audio_only' | 'audio_lyrics' | 'full'

interface LibraryContextType {
  likedSongs: Song[]
  likedSongsLoading: boolean
  likedSongsError: string | null
  downloadedIds: Set<string>
  downloadingIds: Set<string>
  downloadingAppIds: Set<string>
  downloadingLocalIds: Set<string>
  localDownloadedIds: Set<string>
  downloadCount: number
  downloadMetadataError: string | null
  activeChooserSong: Song | null
  openDownloadChooser: (song: Song) => void
  closeDownloadChooser: () => void
  isLiked: (id: string) => boolean
  toggleLike: (song: Song) => Promise<boolean>
  isDownloaded: (id: string) => boolean
  isDownloadedInsideApp: (id: string) => boolean
  isDownloadedLocally: (id: string) => boolean
  downloadSong: (song: Song) => Promise<void>
  downloadInsideApp: (song: Song, packageType?: DownloadPackageType) => Promise<void>
  /** Downloads the songs that are not on the device yet, one by one. Resolves to how many failed. */
  downloadAll: (songs: Song[], onProgress: (current: number, total: number) => void) => Promise<number>
  downloadToDevice: (song: Song) => Promise<void>
  cancelDownload: (id: string, destination?: DownloadDestination) => void
  removeDownloaded: (id: string) => Promise<void>
  removeLocalDownload: (id: string) => void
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
  const [downloadingAppIds, setDownloadingAppIds] = useState<Set<string>>(new Set())
  const [downloadingLocalIds, setDownloadingLocalIds] = useState<Set<string>>(new Set())
  const [localDownloadedIds, setLocalDownloadedIds] = useState<Set<string>>(() => {
    if (typeof window === 'undefined') return new Set()
    const records = getLocalDownloadRecords()
    return new Set(records.map((r) => r.songId))
  })
  const [activeChooserSong, setActiveChooserSong] = useState<Song | null>(null)
  const activeAppDownloadsRef = useRef<Map<string, AbortController>>(new Map())
  const activeLocalDownloadsRef = useRef<Map<string, AbortController>>(new Map())

  const downloadingIds = useMemo(() => {
    const combined = new Set(downloadingAppIds)
    for (const id of downloadingLocalIds) {
      combined.add(id)
    }
    return combined
  }, [downloadingAppIds, downloadingLocalIds])

  const [downloadCount, setDownloadCount] = useState(0)
  const [downloadMetadataError, setDownloadMetadataError] = useState<string | null>(null)
  const blobCache = useRef<Map<string, string>>(new Map())
  const [playlists, setPlaylists] = useState<UserPlaylist[]>(() => {
    if (typeof window === 'undefined') return []
    const cacheKey = user ? `hearttune_user_playlists:${user.id}` : 'hearttune_user_playlists:default'
    return readOfflineCache<UserPlaylist[]>(cacheKey, [])
  })
  const [likedAlbums, setLikedAlbums] = useState<Album[]>(() => {
    if (typeof window === 'undefined') return []
    const cacheKey = user ? `hearttune_liked_albums:${user.id}` : 'hearttune_liked_albums:default'
    return readOfflineCache<Album[]>(cacheKey, [])
  })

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
    const cacheKey = `hearttune_user_playlists:${user.id}`
    if (isOffline()) {
      setPlaylists(readOfflineCache<UserPlaylist[]>(cacheKey, []))
      return
    }
    try {
      const data = await getUserPlaylists(user.id)
      setPlaylists(data)
      writeOfflineCache(cacheKey, data)
    } catch (err) {
      console.warn('Failed to refresh playlists', err)
      setPlaylists(readOfflineCache<UserPlaylist[]>(cacheKey, []))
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

  const openDownloadChooser = useCallback((song: Song) => {
    setActiveChooserSong(song)
  }, [])

  const closeDownloadChooser = useCallback(() => {
    setActiveChooserSong(null)
  }, [])

  const isDownloadedInsideApp = useCallback(
    (id: string) => downloadedIds.has(id),
    [downloadedIds]
  )

  const isDownloadedLocally = useCallback(
    (id: string) => localDownloadedIds.has(id),
    [localDownloadedIds]
  )

  const cancelDownload = useCallback((id: string, destination?: DownloadDestination) => {
    if (!destination || destination === 'app') {
      const controller = activeAppDownloadsRef.current.get(id)
      if (controller) {
        controller.abort()
        activeAppDownloadsRef.current.delete(id)
      }
      setDownloadingAppIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
    if (!destination || destination === 'local') {
      const controller = activeLocalDownloadsRef.current.get(id)
      if (controller) {
        controller.abort()
        activeLocalDownloadsRef.current.delete(id)
      }
      setDownloadingLocalIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }, [])

  const downloadInsideApp = useCallback(
    async (song: Song, packageType: DownloadPackageType = 'full') => {
      if (downloadingAppIds.has(song.id) || downloadedIds.has(song.id)) return

      const controller = new AbortController()
      activeAppDownloadsRef.current.set(song.id, controller)
      setDownloadingAppIds((prev) => new Set(prev).add(song.id))

      try {
        const { url, song: resolved } = await getPlayableAudioUrl(song)
        if (controller.signal.aborted) return

        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) {
          throw new Error(`Failed to fetch audio stream: HTTP ${response.status}`)
        }
        const blob = await response.blob()
        if (!blob || blob.size === 0) {
          throw new Error('Downloaded audio stream is empty')
        }

        if (controller.signal.aborted) return

        // 1. Fetch artwork only if requested in package (Audio + artwork + lyrics)
        let artworkBlob: Blob | undefined
        if (packageType === 'full') {
          const artworkUrl = getArtworkUrl(resolved.image, '500x500')
          if (artworkUrl && artworkUrl !== FALLBACK_ARTWORK_URL && !controller.signal.aborted) {
            const fetchUrls = [
              artworkUrl,
              mirrorArtworkUrl(artworkUrl, '500x500'),
              `/api/artwork?url=${encodeURIComponent(artworkUrl)}`,
            ].filter(Boolean)

            for (const candidate of fetchUrls) {
              if (controller.signal.aborted) break
              try {
                const artRes = await fetch(candidate, { signal: controller.signal })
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
                        await imgCache.put(
                          cUrl,
                          new Response(artworkBlob.slice(), {
                            headers: { 'Content-Type': artworkBlob.type || 'image/jpeg' },
                          })
                        )
                      }
                    } catch (err) {
                      console.warn('Failed to cache artwork in window caches', err)
                    }
                    break
                  }
                }
              } catch (err) {
                if (controller.signal.aborted) break
                console.warn('Failed to fetch artwork blob candidate during download', candidate, err)
              }
            }
          }
        }

        if (controller.signal.aborted) return

        // 2. Fetch lyrics if package is 'audio_lyrics' or 'full'
        let lyrics: LyricsData | null = null
        if (packageType !== 'audio_only' && !controller.signal.aborted) {
          try {
            const normLyrics = await lyricsService.getLyricsForSong(resolved, { signal: controller.signal })
            if (normLyrics) {
              lyrics = {
                plainLyrics: normLyrics.plainLyrics || null,
                syncedLyrics: normLyrics.syncedLyricsRaw || null,
              }
            }
          } catch (err) {
            console.warn('Failed to fetch lyrics during download', err)
          }
        }

        if (controller.signal.aborted) return

        await saveDownload(resolved, blob, artworkBlob, lyrics)
        blobCache.current.set(song.id, URL.createObjectURL(blob))
        setDownloadedIds((prev) => new Set(prev).add(song.id))

        if (user && !controller.signal.aborted) {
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
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          console.log('[DownloadManager] in-app download aborted for', song.id)
          return
        }
        console.error('[DownloadManager] in-app download failed:', err)
        throw err
      } finally {
        activeAppDownloadsRef.current.delete(song.id)
        setDownloadingAppIds((prev) => {
          const next = new Set(prev)
          next.delete(song.id)
          return next
        })
        await refreshDownloads()
      }
    },
    [downloadedIds, downloadingAppIds, refreshDownloads, user]
  )

  const downloadAll = useCallback<LibraryContextType['downloadAll']>(
    async (songs, onProgress) => {
      const missing = songs.filter((song) => !downloadedIds.has(song.id))
      let failed = 0
      for (const [index, song] of missing.entries()) {
        onProgress(index + 1, missing.length)
        // It logs the reason itself. The rest should still be tried.
        await downloadInsideApp(song).catch(() => {
          failed += 1
        })
      }
      if (failed) {
        showToast(`${failed} of ${missing.length} songs couldn't be downloaded. Try again later.`, 'error')
      } else if (missing.length) {
        showToast(missing.length === 1 ? 'Downloaded 1 song' : `Downloaded ${missing.length} songs`)
      }
      return failed
    },
    [downloadInsideApp, downloadedIds]
  )

  const downloadToDevice = useCallback(
    async (song: Song) => {
      if (downloadingLocalIds.has(song.id)) return

      const controller = new AbortController()
      activeLocalDownloadsRef.current.set(song.id, controller)
      setDownloadingLocalIds((prev) => new Set(prev).add(song.id))

      try {
        let blob: Blob | null = null
        let audioUrl: string | undefined

        // Section 31: Reuse already-stored offline in-app audio blob if available
        const existingOffline = await getDownload(song.id)
        if (existingOffline && existingOffline.blob && existingOffline.blob.size > 0) {
          console.log('[DownloadManager] Reusing existing offline in-app audio blob for local download')
          blob = existingOffline.blob
          audioUrl = existingOffline.originalRemoteUrl
        } else {
          // Fetch from network
          const { url } = await getPlayableAudioUrl(song)
          audioUrl = url
          if (controller.signal.aborted) return

          const response = await fetch(url, { signal: controller.signal })
          if (!response.ok) {
            throw new Error(`Failed to fetch audio stream: HTTP ${response.status}`)
          }
          const fetchedBlob = await response.blob()
          if (!fetchedBlob || fetchedBlob.size === 0) {
            throw new Error('Downloaded audio stream is empty')
          }
          blob = fetchedBlob
        }

        if (controller.signal.aborted || !blob) return

        // Section 16 & 17: Determine actual format and generate clean filename
        const ext = determineAudioExtension(blob.type, audioUrl)
        const filename = generateLocalDownloadFilename(song, ext)

        // Save to device using native browser download capability
        const saved = await saveAudioBlobToDevice(blob, filename)
        if (saved) {
          saveLocalDownloadRecord({
            songId: song.id,
            title: song.name,
            artist: song.artists?.primary?.map((a) => a.name).join(', ') || 'Unknown Artist',
            album: song.album?.name,
            filename,
            fileSize: blob.size,
            mimeType: blob.type || `audio/${ext}`,
            downloadedAt: Date.now(),
            duration: Number(song.duration) || 0,
            imageUrl: song.image?.[0]?.url || '',
            downloadUrl: audioUrl,
          })
          setLocalDownloadedIds((prev) => new Set(prev).add(song.id))

          // Seamless offline availability: persist into app offline storage so song plays perfectly inside HeartTune
          if (!existingOffline) {
            void saveDownload(song, blob).catch(() => {})
            setDownloadedIds((prev) => new Set(prev).add(song.id))
          }

          if (user && !controller.signal.aborted) {
            try {
              await saveDownloadMetadata(user.id, song)
            } catch {
              // Silently ignore background cloud sync error for local download
            }
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          console.log('[DownloadManager] local device download aborted for', song.id)
          return
        }
        console.error('[DownloadManager] local device download failed:', err)
        throw err
      } finally {
        activeLocalDownloadsRef.current.delete(song.id)
        setDownloadingLocalIds((prev) => {
          const next = new Set(prev)
          next.delete(song.id)
          return next
        })
      }
    },
    [downloadingLocalIds, user]
  )

  const downloadSong = downloadInsideApp

  const removeLocalDownload = useCallback((songId: string) => {
    removeLocalDownloadRecord(songId)
    setLocalDownloadedIds((prev) => {
      const next = new Set(prev)
      next.delete(songId)
      return next
    })
  }, [])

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
      downloadingAppIds,
      downloadingLocalIds,
      localDownloadedIds,
      downloadCount,
      downloadMetadataError,
      activeChooserSong,
      openDownloadChooser,
      closeDownloadChooser,
      isLiked: (id: string) => isSongLiked(id),
      toggleLike,
      playlists,
      refreshPlaylists,
      likedAlbums,
      isAlbumLiked,
      toggleLikedAlbum,
      isDownloaded: (id: string) => downloadedIds.has(id),
      isDownloadedInsideApp,
      isDownloadedLocally,
      downloadSong,
      downloadInsideApp,
      downloadAll,
      downloadToDevice,
      cancelDownload,
      removeDownloaded,
      removeLocalDownload,
      refreshDownloads,
      getLocalUrl,
    }),
    [
      downloadCount,
      downloadMetadataError,
      downloadedIds,
      downloadingIds,
      downloadingAppIds,
      downloadingLocalIds,
      localDownloadedIds,
      activeChooserSong,
      openDownloadChooser,
      closeDownloadChooser,
      likedSongs,
      likedSongsError,
      likedSongsLoading,
      isSongLiked,
      isDownloadedInsideApp,
      isDownloadedLocally,
      downloadSong,
      downloadInsideApp,
      downloadAll,
      downloadToDevice,
      cancelDownload,
      removeDownloaded,
      removeLocalDownload,
      getLocalUrl,
      playlists,
      refreshPlaylists,
      likedAlbums,
      isAlbumLiked,
      toggleLikedAlbum,
      refreshDownloads,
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
