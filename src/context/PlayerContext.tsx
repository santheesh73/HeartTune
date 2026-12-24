import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  type ReactNode,
} from 'react'
import type { Song } from '../types'
import {
  filterFullSongs,
  getAlbum,
  getBestAudioUrl,
  getHomeQuery,
  getSongDuration,
  isPreviewClip,
  preferLanguageSongs,
  searchSongs,
  searchRelatedSongs,
} from '../api/saavn'
import { isSameSongOrKeyword, buildContextualQueueForSearchSong } from '../lib/utils/searchQueue'
import {
  areSongsDuplicate,
  deduplicateSongList,
  filterUniqueCandidates,
} from '../lib/utils/queueDeduplication'
import {
  getCanonicalSongKey,
  getLeadSongKey,
} from '../lib/recommendation/deduplication/songIdentity'
import { useAuth } from '../hooks/useAuth'
import { useLanguage } from './LanguageContext'
import { addRecentlyPlayed } from '../services/recentlyPlayedService'
import { getEffectiveUserId } from '../utils/userSession'
import { QUERY_CACHE_KEY } from '../utils/userScope'
import { isOfflineError } from '../services/serviceUtils'
import { offlineRepository, getDownload, updatePlaybackPosition } from '../utils/downloads'
import { findRelatedSongs } from '../lib/search/relatedSongsEngine'
import { audioAnalysisService } from '../services/visualizer/audioAnalysisService'
import { smartMixEngine } from '../services/smartmix/smartMixEngine'
import { preloadArtwork, getArtworkUrl, getSourceArtworkUrl, resizeArtworkUrl, FALLBACK_ARTWORK_URL } from '../lib/utils/artwork'
import { performanceTracker } from '../utils/performanceMetrics'
import {
  prefetchManager,
  getUpcomingQueueTracks,
  getOptimalPrefetchWindow,
} from '../lib/player/prefetchManager'
import {
  playbackDiagnostics,
  type PlaybackStatus,
} from '../lib/player/playbackDiagnostics'
import { recordInteraction } from '../lib/interaction/interactionService'

export type { PlaybackStatus }

const queueStorageKey = (userId: string) => `hearttune_queue_state:${userId}`

function sanitizeSongForStorage(song: Song | null): Song | null {
  if (!song) return null
  return {
    id: song.id,
    name: song.name,
    type: song.type,
    year: song.year,
    duration: song.duration,
    language: song.language,
    album: song.album,
    artists: {
      primary: song.artists?.primary || [],
      all: song.artists?.all,
    },
    image: song.image,
    downloadUrl: song.downloadUrl,
    url: song.url,
    playCount: song.playCount,
    _userAdded: song._userAdded,
    _queueUid: song._queueUid,
  }
}

function saveQueueStateSafely(userId: string | undefined, state: {
  currentSong: Song | null
  queue: Song[]
  queueIndex: number
  progress: number
  shuffle: boolean
  repeat: unknown
}) {
  if (typeof window === 'undefined' || !userId) return

  try {
    if (state.queue.length > 0 || state.currentSong) {
      // Store a sliding window of up to 30 songs to avoid excessive localStorage payload
      const windowStart = Math.max(0, state.queueIndex - 5)
      const windowEnd = Math.min(state.queue.length, windowStart + 30)
      const trimmedQueue = state.queue.slice(windowStart, windowEnd).map((s) => sanitizeSongForStorage(s) as Song)
      const relativeIndex = state.queueIndex - windowStart

      const payload = JSON.stringify({
        currentSong: sanitizeSongForStorage(state.currentSong),
        queue: trimmedQueue,
        queueIndex: Math.max(0, relativeIndex),
        progress: state.progress,
        shuffle: state.shuffle,
        repeat: state.repeat,
      })

      localStorage.setItem(queueStorageKey(userId), payload)
    } else {
      localStorage.removeItem(queueStorageKey(userId))
    }
  } catch {
    // If quota exceeded, clean up bloated non-essential caches and retry with minimal state
    try {
      localStorage.removeItem(QUERY_CACHE_KEY)
      if (state.currentSong) {
        localStorage.setItem(
          queueStorageKey(userId),
          JSON.stringify({
            currentSong: sanitizeSongForStorage(state.currentSong),
            queue: [sanitizeSongForStorage(state.currentSong)],
            queueIndex: 0,
            progress: state.progress,
            shuffle: state.shuffle,
            repeat: state.repeat,
          })
        )
      }
    } catch {
      // Gracefully ignore if storage remains unavailable
    }
  }
}

function loadQueueState(userId: string | undefined) {
  if (typeof window === 'undefined' || !userId) return null
  try {
    const saved = localStorage.getItem(queueStorageKey(userId))
    if (saved) return JSON.parse(saved)
  } catch (e) {
    console.warn('Failed to load queue state', e)
  }
  return null
}

function loadInitialQueueState(userId: string | undefined) {
  const raw = loadQueueState(userId)
  if (!raw) return null
  if (raw.queue && Array.isArray(raw.queue)) {
    const { queue: cleanQueue, newIndex } = deduplicateSongList(raw.queue, {
      keepIndex: raw.queueIndex || 0,
      allowUserAddedDuplicates: true,
    })
    return {
      ...raw,
      queue: cleanQueue,
      queueIndex: newIndex,
    }
  }
  return raw
}

interface PlayerContextType {
  currentSong: Song | null
  queue: Song[]
  queueIndex: number
  isPlaying: boolean
  playbackStatus: PlaybackStatus
  loadingSongId: string | null
  volume: number
  shuffle: boolean
  repeat: 'off' | 'all' | 'one'
  playSong: (song: Song, queue?: Song[]) => void
  playSongFromSearch: (song: Song, searchCandidates?: Song[]) => void
  addToQueue: (song: Song) => boolean
  playQueueAt: (index: number) => void
  removeFromQueue: (index: number) => void
  togglePlay: () => void
  playNext: () => void
  playPrev: () => void
  seek: (time: number) => void
  setVolume: (v: number) => void
  toggleShuffle: () => void
  toggleRepeat: () => void
  moveInQueue: (fromIndex: number, toIndex: number) => void
  playSongNext: (song: Song) => void
  playSongLater: (song: Song) => void
  clearQueue: () => void
  reorderQueue: (newQueue: Song[]) => void
  isPlayerExpanded: boolean
  setIsPlayerExpanded: React.Dispatch<React.SetStateAction<boolean>>
}

type ProgressListener = (state: { progress: number; duration: number }) => void

class PlayerProgressStore {
  private state = { progress: 0, duration: 0 }
  private listeners = new Set<ProgressListener>()

  getState() {
    return this.state
  }

  update(progress: number, duration?: number) {
    this.state.progress = progress
    if (typeof duration === 'number' && duration > 0) {
      this.state.duration = duration
    }
    this.listeners.forEach((listener) => {
      try {
        listener(this.state)
      } catch {
        // Safe catch
      }
    })
  }

  reset() {
    this.state.duration = 0
    this.update(0)
  }

  subscribe(listener: ProgressListener) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

export const playerProgressStore = new PlayerProgressStore()

const PlayerContext = createContext<PlayerContextType | null>(null)

const CACHE_EXPIRY = 60 * 60 * 1000 // 1 hour

export interface CachedStream {
  url: string
  song: Song
  expiresAt: number
  isLocal?: boolean
}

export function getFastTrackUrl(
  song: Song | null,
  cache: Map<string, CachedStream>,
  failedUrls?: Set<string>
): { url: string; resolvedSong: Song; isLocal?: boolean } | null {
  if (!song) return null

  // 1. Check in-memory stream cache
  const cached = cache.get(song.id)
  if (
    cached &&
    (!failedUrls || !failedUrls.has(cached.url)) &&
    (cached.isLocal || cached.expiresAt > Date.now()) &&
    cached.url &&
    !cached.url.includes('preview.saavncdn.com')
  ) {
    return { url: cached.url, resolvedSong: cached.song, isLocal: cached.isLocal }
  }

  // If offline, NEVER return remote URLs from fast track
  const isOnline = typeof navigator === 'undefined' || navigator.onLine
  if (!isOnline) {
    return null
  }

  // 2. Check prefetchManager cache for pre-resolved playable stream
  const prefetched = prefetchManager.getCache(song.id)
  if (
    prefetched &&
    (!failedUrls || !failedUrls.has(prefetched.url)) &&
    prefetched.url &&
    !prefetched.url.includes('preview.saavncdn.com')
  ) {
    return { url: prefetched.url, resolvedSong: prefetched.song, isLocal: false }
  }

  // 3. Check if the song itself already has valid downloadUrl and is not a preview clip
  if (!isPreviewClip(song) && song.downloadUrl && song.downloadUrl.length > 0) {
    const url = getBestAudioUrl(song)
    const effectiveUrl = failedUrls && failedUrls.has(url) ? getBestAudioUrl(song, failedUrls) : url
    if (effectiveUrl && !effectiveUrl.includes('preview.saavncdn.com')) {
      return { url: effectiveUrl, resolvedSong: song, isLocal: false }
    }
  }

  return null
}

const sessionBlobUrlMap = new Map<string, string>()

export function getOrCreateBlobUrl(songId: string, blob: Blob): string {
  const existing = sessionBlobUrlMap.get(songId)
  if (existing) return existing

  const mime = blob.type && blob.type.startsWith('audio/') ? blob.type : 'audio/mp4'
  const normalizedBlob = blob.type === mime ? blob : new Blob([blob], { type: mime })
  const url = URL.createObjectURL(normalizedBlob)
  sessionBlobUrlMap.set(songId, url)
  return url
}

/**
 * Authoritative Local-First Audio Source Resolver
 * Prioritizes local downloaded audio over network in all circumstances.
 */
export async function resolvePlayableSource(
  song: Song | null,
  cache: Map<string, CachedStream>,
  failedUrls?: Set<string>
): Promise<{ url: string; resolvedSong: Song; isLocal: boolean } | null> {
  if (!song || !song.id) return null

  console.log(`[Player] resolving source for ${song.name || song.id}`)

  // 1. Check in-memory stream cache if local blob is already active
  const cached = cache.get(song.id)
  if (cached?.isLocal && cached.url && cached.url.startsWith('blob:') && (!failedUrls || !failedUrls.has(cached.url))) {
    console.log(`[Offline] local audio found in cache for ${song.id}`)
    console.log(`[Player] source = local`)
    return { url: cached.url, resolvedSong: cached.song, isLocal: true }
  }

  // 2. Check authoritative persistent local offline storage (IndexedDB)
  try {
    const downloaded = await offlineRepository.getDownloadedSong(song.id)
    if (downloaded && downloaded.blob && downloaded.blob.size > 0) {
      console.log(`[Offline] local audio found for ${song.id}`)
      console.log(`[Offline] creating local playback source for ${song.id}`)
      const localBlobUrl = getOrCreateBlobUrl(song.id, downloaded.blob)
      const resolvedSong = downloaded.song || song
      cache.set(song.id, {
        url: localBlobUrl,
        song: resolvedSong,
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        isLocal: true,
      })
      console.log(`[Offline] playback source resolved for ${song.id}`)
      console.log(`[Player] source = local`)
      return { url: localBlobUrl, resolvedSong, isLocal: true }
    }
  } catch (err) {
    console.warn('[Offline] check failed for', song.id, err)
  }

  console.log(`[Offline] local audio missing for ${song.id}`)

  // 3. Network availability check
  const isOnline = typeof navigator === 'undefined' || navigator.onLine
  if (!isOnline) {
    console.log(`[Player] offline and track not downloaded: ${song.name || song.id}`)
    return null
  }

  // 4. Remote network resolution
  console.log(`[Player] source = remote for ${song.name || song.id}`)

  // In-memory remote cache check
  if (
    cached &&
    !cached.isLocal &&
    cached.expiresAt > Date.now() &&
    cached.url &&
    (!failedUrls || !failedUrls.has(cached.url)) &&
    !cached.url.includes('preview.saavncdn.com')
  ) {
    return { url: cached.url, resolvedSong: cached.song, isLocal: false }
  }

  // Check prefetchManager cache
  const prefetched = prefetchManager.getCache(song.id)
  if (
    prefetched &&
    prefetched.url &&
    (!failedUrls || !failedUrls.has(prefetched.url)) &&
    !prefetched.url.includes('preview.saavncdn.com')
  ) {
    return { url: prefetched.url, resolvedSong: prefetched.song, isLocal: false }
  }

  // Check if song has valid downloadUrl and is not preview clip
  if (!isPreviewClip(song) && song.downloadUrl && song.downloadUrl.length > 0) {
    const directUrl = getBestAudioUrl(song, failedUrls)
    if (directUrl && !directUrl.includes('preview.saavncdn.com')) {
      cache.set(song.id, {
        url: directUrl,
        song,
        expiresAt: Date.now() + CACHE_EXPIRY,
        isLocal: false,
      })
      return { url: directUrl, resolvedSong: song, isLocal: false }
    }
  }

  // Resolve via prefetchManager network API
  try {
    const playable = await prefetchManager.resolveTrack(song)
    if (playable && playable.url) {
      cache.set(song.id, {
        url: playable.url,
        song: playable.song,
        expiresAt: playable.expiresAt || Date.now() + CACHE_EXPIRY,
        isLocal: false,
      })
      return { url: playable.url, resolvedSong: playable.song, isLocal: false }
    }
  } catch (err) {
    console.warn('[Player] remote resolution failed for', song.name || song.id, err)
  }

  return null
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const { language } = useLanguage()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  
  const [initialState] = useState(() => loadInitialQueueState(user?.id))
  const [currentSong, setCurrentSong] = useState<Song | null>(initialState?.currentSong || null)
  const [queue, setQueue] = useState<Song[]>(initialState?.queue || [])
  const [queueIndex, setQueueIndex] = useState(initialState?.queueIndex || 0)
  const [isPlaying, setIsPlaying] = useState(false)
  const durationRef = useRef(initialState?.currentSong?.duration || 0)
  const progressRef = useRef(initialState?.progress || 0)

  useEffect(() => {
    if (initialState?.progress || initialState?.currentSong?.duration) {
      playerProgressStore.update(initialState?.progress || 0, initialState?.currentSong?.duration || 0)
    }
  }, [initialState])

  const setProgress = useCallback((time: number) => {
    progressRef.current = time
    playerProgressStore.update(time, durationRef.current)
  }, [])

  const setDuration = useCallback((d: number) => {
    durationRef.current = d
    playerProgressStore.update(progressRef.current, d)
  }, [])

  // Preload current and upcoming artwork immediately on startup and when currentSong changes
  useEffect(() => {
    if (currentSong?.id) {
      performanceTracker.record('CURRENT_TRACK_RESTORED', { trackId: currentSong.id })
      preloadArtwork(currentSong.image, '500x500')
      preloadArtwork(currentSong.image, '150x150')
      performanceTracker.record('ARTWORK_READY', { trackId: currentSong.id })

      // Preload next upcoming track artwork in background
      if (queue.length > 0) {
        const nextIdx = (queueIndex + 1) % queue.length
        const nextSong = queue[nextIdx]
        if (nextSong && nextSong.id !== currentSong.id) {
          preloadArtwork(nextSong.image, '150x150')
        }
      }
    }
  }, [currentSong?.id, currentSong?.image, queue, queueIndex])

  const [volume, setVolumeState] = useState(0.8)
  const volumeRef = useRef(volume)
  useEffect(() => {
    volumeRef.current = volume
  }, [volume])
  const [shuffle, setShuffle] = useState(initialState?.shuffle || false)
  const [repeat, setRepeat] = useState<'off' | 'all' | 'one'>(initialState?.repeat || 'off')
  const [isPlayerExpanded, setIsPlayerExpanded] = useState(false)
  
  const [loadingSongId, setLoadingSongId] = useState<string | null>(null)
  const [playbackStatus, setPlaybackStatus] = useState<PlaybackStatus>('idle')
  const playbackStatusRef = useRef<PlaybackStatus>('idle')
  useEffect(() => {
    playbackStatusRef.current = playbackStatus
    playbackDiagnostics.recordState(playbackStatus)
  }, [playbackStatus])
  const isRecoveringStreamRef = useRef(false)
  
  const blobUrlRef = useRef<string | null>(null)

  const queueRef = useRef(queue)
  const queueIndexRef = useRef(queueIndex)
  const shuffleRef = useRef(shuffle)
  const repeatRef = useRef(repeat)
  const languageRef = useRef(language)
  const currentSongRef = useRef<Song | null>(currentSong)
  const isPlayingRef = useRef(isPlaying)
  const isExplicitlyPausedRef = useRef(false)
  const userRef = useRef(user)
  const loadingSongIdRef = useRef<string | null>(null)
  const switchRequestIdRef = useRef(0)
  const pendingSwitchTrackIdRef = useRef<string | null>(null)
  const activeFetchAbortControllerRef = useRef<AbortController | null>(null)
  
  // Refs for media session callbacks and hoisted handlers
  const togglePlayRef = useRef<() => void>(() => {})
  const playNextRef = useRef<(isFromEnded?: boolean) => void | Promise<void>>(() => {})
  const playPrevRef = useRef<() => void>(() => {})
  const seekRef = useRef<(t: number) => void>(() => {})
  const preloadUpcomingTracksRef = useRef<() => Promise<void>>(async () => {})
  const loadAndPlayRef = useRef<
    (
      song: Song,
      forceResumeProgress?: boolean,
      pendingQueueContext?: { queue: Song[]; index: number }
    ) => Promise<boolean>
  >(async () => false)
  
  const autoplayPromiseRef = useRef<Promise<Song[]> | null>(null)
  const isAdvancingRef = useRef(false)
  const retryCountRef = useRef(0)
  const restoreProgressRef = useRef(initialState?.progress || 0)
  const failedTrackIdsRef = useRef<Set<string>>(new Set())
  const failedUrlsForSongRef = useRef<Map<string, Set<string>>>(new Map())
  const isBufferingRef = useRef(false)
  const consecutiveFailuresRef = useRef(0)

  // In-memory cache for resolved stream URLs
  // Map of songId -> CachedStream
  const streamCacheRef = useRef<Map<string, CachedStream>>(new Map())
  const nextShuffleIndexRef = useRef<number | null>(null)
  const shuffleHistoryRef = useRef<number[]>([])
  const playedShuffleIndicesRef = useRef<Set<number>>(new Set())

  useEffect(() => {
    userRef.current = user
  }, [user])

  // This provider belongs to one user (see UserScope in App.tsx), so when it goes, the music
  // goes, and nothing still loading may start it again.
  useEffect(() => {
    const audio = audioRef.current
    return () => {
      switchRequestIdRef.current += 1
      playerProgressStore.reset()
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = null
        navigator.mediaSession.playbackState = 'none'
      }
      if (audio) {
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
      }
    }
  }, [])

  // Sync state changes with refs
  useEffect(() => {
    queueRef.current = queue
    queueIndexRef.current = queueIndex
    shuffleRef.current = shuffle
    repeatRef.current = repeat
    languageRef.current = language
    currentSongRef.current = currentSong
    isPlayingRef.current = isPlaying
    if (audioRef.current) {
      audioRef.current.loop = repeat === 'one'
    }

    saveQueueStateSafely(userRef.current?.id, {
      currentSong,
      queue,
      queueIndex,
      progress: progressRef.current,
      shuffle,
      repeat,
    })
  }, [currentSong, language, queue, queueIndex, repeat, shuffle, isPlaying])

  // Proactively trigger next-track prefetching immediately whenever playback starts or queue/track state changes
  useEffect(() => {
    if (currentSong && isPlaying) {
      void preloadUpcomingTracksRef.current?.()
    }
  }, [currentSong, queue.length, queueIndex, shuffle, repeat, isPlaying])

  const updateDuration = useCallback((audio: HTMLAudioElement, song: Song | null) => {
    setDuration(getSongDuration(song, audio.duration))
  }, [setDuration])

  const updateMediaSession = useCallback((song: Song | null) => {
    if ('mediaSession' in navigator && song) {
      const artistName = song.artists?.primary?.map(a => a.name).join(', ') || 'Unknown Artist'
      const artwork: MediaImage[] = []

      if (song.image && song.image.length > 0) {
        for (const img of song.image) {
          if (img.url) {
            artwork.push({
              src: img.url,
              sizes: img.quality || '500x500',
              type: 'image/jpeg',
            })
          }
        }
      }

      const songArtworkUrl =
        getSourceArtworkUrl(song.image, '500x500') ||
        getArtworkUrl(song.image, '500x500') ||
        ''
      const hasSongArtwork = Boolean(songArtworkUrl && songArtworkUrl !== FALLBACK_ARTWORK_URL)

      if (hasSongArtwork) {
        // Standard MediaSession artwork sizes expected by OS widgets (Windows SMTC, Android, iOS, macOS)
        // Ensure high-resolution song artwork takes absolute priority over app icons in all OS widgets
        artwork.push(
          { src: resizeArtworkUrl(songArtworkUrl, '512x512') || songArtworkUrl, sizes: '512x512', type: 'image/jpeg' },
          { src: resizeArtworkUrl(songArtworkUrl, '384x384') || songArtworkUrl, sizes: '384x384', type: 'image/jpeg' },
          { src: resizeArtworkUrl(songArtworkUrl, '256x256') || songArtworkUrl, sizes: '256x256', type: 'image/jpeg' },
          { src: resizeArtworkUrl(songArtworkUrl, '192x192') || songArtworkUrl, sizes: '192x192', type: 'image/jpeg' },
          { src: resizeArtworkUrl(songArtworkUrl, '128x128') || songArtworkUrl, sizes: '128x128', type: 'image/jpeg' },
          { src: resizeArtworkUrl(songArtworkUrl, '96x96') || songArtworkUrl, sizes: '96x96', type: 'image/jpeg' }
        )
      } else {
        // Only fallback to HeartTune logo if no song artwork is available
        artwork.push(
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }
        )
      }

      const toAbsoluteUrl = (url: string): string => {
        if (!url) return ''
        if (typeof window === 'undefined') return url
        try {
          const resolved = new URL(url, window.location.origin)
          if (resolved.protocol === 'http:' && !resolved.hostname.includes('localhost') && !resolved.hostname.includes('127.0.0.1')) {
            resolved.protocol = 'https:'
          }
          return resolved.href
        } catch {
          return url
        }
      }

      const resolvedArtwork: MediaImage[] = artwork.map((item) => ({
        ...item,
        src: toAbsoluteUrl(item.src),
      })).filter((item) => Boolean(item.src))

      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: song.name,
          artist: artistName,
          album: song.album?.name || 'HeartTune',
          artwork: resolvedArtwork,
        })
      } catch (e) {
        console.warn('Unable to set mediaSession metadata:', e)
      }
    }
  }, [])

  // Keep OS media widgets (Windows SMTC, Android/iOS lock screen) synchronized with currentSong artwork
  useEffect(() => {
    if (currentSong) {
      updateMediaSession(currentSong)
    }
  }, [currentSong, updateMediaSession])


  // Proactively prefetch autoplay tracks before queue runs out
  const prefetchAutoplaySongs = useCallback(async (): Promise<Song[]> => {
    if (autoplayPromiseRef.current) {
      return autoplayPromiseRef.current
    }

    const q = queueRef.current
    const idx = queueIndexRef.current
    // Only prefetch if we are nearing the end of the queue (within 2 songs)
    if (q.length > 0 && idx < q.length - 2) return []

    const fetchPromise = (async () => {
      try {
        const activeSong = currentSongRef.current
        const activeLanguage = languageRef.current

        // Track all existing songs in the queue and active song so autoplay recommendations NEVER duplicate them
        const currentQueue = queueRef.current
        const seenIds = new Set<string>()
        const seenCanonicalKeys = new Set<string>()
        const seenLeadKeys = new Set<string>()

        for (const s of currentQueue) {
          if (!s) continue
          if (s.id) seenIds.add(s.id)
          const ck = getCanonicalSongKey(s)
          if (ck) seenCanonicalKeys.add(ck)
          const lk = getLeadSongKey(s)
          if (lk) seenLeadKeys.add(lk)
        }
        if (activeSong) {
          if (activeSong.id) seenIds.add(activeSong.id)
          const ck = getCanonicalSongKey(activeSong)
          if (ck) seenCanonicalKeys.add(ck)
          const lk = getLeadSongKey(activeSong)
          if (lk) seenLeadKeys.add(lk)
        }

        const recommendations: Song[] = []

        const isUniqueCandidate = (candidate: Song | null | undefined): candidate is Song => {
          if (!candidate || !candidate.id) return false
          if (seenIds.has(candidate.id)) return false

          const ck = getCanonicalSongKey(candidate)
          if (ck && seenCanonicalKeys.has(ck)) return false

          const lk = getLeadSongKey(candidate)
          if (lk && seenLeadKeys.has(lk)) return false

          if (activeSong && (areSongsDuplicate(activeSong, candidate) || isSameSongOrKeyword(activeSong, candidate))) {
            return false
          }

          for (const s of currentQueue) {
            if (areSongsDuplicate(s, candidate)) return false
          }

          for (const r of recommendations) {
            if (areSongsDuplicate(r, candidate)) return false
          }

          return true
        }

        const addCandidate = (s: Song | null | undefined): boolean => {
          if (!isUniqueCandidate(s)) return false
          seenIds.add(s.id)
          const ck = getCanonicalSongKey(s)
          if (ck) seenCanonicalKeys.add(ck)
          const lk = getLeadSongKey(s)
          if (lk) seenLeadKeys.add(lk)
          recommendations.push(s)
          return true
        }

        // 0. Smart Mix / Continue the Vibe engine (highest contextual precision)
        if (smartMixEngine.getIsEnabled() && activeSong) {
          try {
            const vibeSongs = await smartMixEngine.getNextVibeTracks(
              {
                currentSong: activeSong,
                queue: currentQueue,
                queueIndex: idx,
                language: activeLanguage,
              },
              8
            )
            for (const song of vibeSongs) {
              addCandidate(song)
            }
          } catch {
            // Safe fallback
          }
        }

        // 1. Try other songs from the SAME MOVIE / ALBUM first!
        if (activeSong?.album?.id) {
          try {
            const albumData = await getAlbum(activeSong.album.id)
            if (albumData?.songs && Array.isArray(albumData.songs)) {
              const albumSongs = filterFullSongs(albumData.songs)
              for (const song of albumSongs) {
                addCandidate(song)
              }
            }
          } catch {
            // Ignore album fetch error
          }
        }

        // 2. Try multi-signal musical recommendation using 32-dim vector embeddings
        if (activeSong && recommendations.length < 8) {
          try {
            const related = await findRelatedSongs({
              referenceSong: activeSong,
              query: activeSong.name,
              existingSongIds: seenIds,
              limit: 20,
            })
            const valid = preferLanguageSongs(filterFullSongs(related), activeLanguage)
            for (const song of valid) {
              addCandidate(song)
            }
          } catch {
            // Fallback below
          }
        }

        // 3. Fallback to related songs by artist if few candidates
        if (recommendations.length < 5 && activeSong?.artists?.primary?.[0]) {
          const primaryArtist = activeSong.artists.primary[0]
          const artist = typeof primaryArtist === 'string' ? primaryArtist : primaryArtist.name
          if (artist) {
            try {
              const related = await searchRelatedSongs(artist, 25)
              const valid = preferLanguageSongs(filterFullSongs(related.results), activeLanguage)
              for (const song of valid) {
                addCandidate(song)
              }
            } catch {
              // Ignore related song fetch errors
            }
          }
        }

        // 4. Fallback to trending in the same language
        if (!recommendations.length) {
          try {
            const { results } = await searchSongs(getHomeQuery(activeLanguage), 1, 30)
            const valid = preferLanguageSongs(filterFullSongs(results), activeLanguage)
            for (const song of valid) {
              addCandidate(song)
            }
          } catch {
            // Ignore trending fetch errors
          }
        }

        if (recommendations.length > 0) {
          // Pre-cache URLs for the first few recommendations immediately
          for (const rec of recommendations.slice(0, 3)) {
            if (!isPreviewClip(rec) && rec.downloadUrl?.length) {
              const u = getBestAudioUrl(rec)
              if (u) {
                streamCacheRef.current.set(rec.id, {
                  url: u,
                  song: rec,
                  expiresAt: Date.now() + CACHE_EXPIRY,
                })
              }
            }
          }

          setQueue(prev => {
            const merged = [...prev]
            const filteredRecs = filterUniqueCandidates(recommendations, merged)
            if (filteredRecs.length === 0) return prev
            const nextQueue = [...merged, ...filteredRecs]
            queueRef.current = nextQueue
            return nextQueue
          })
        }

        return recommendations
      } catch (error) {
        console.warn('Unable to prefetch smart recommendations:', error)
        return []
      } finally {
        autoplayPromiseRef.current = null
      }
    })()

    autoplayPromiseRef.current = fetchPromise
    return fetchPromise
  }, [])

  // Proactively pre-resolves upcoming tracks in the background using prefetchManager and streamCacheRef
  const preloadUpcomingTracks = useCallback(async () => {
    try {
      const q = queueRef.current
      const idx = queueIndexRef.current
      const cur = currentSongRef.current
      const sh = shuffleRef.current
      const rep = repeatRef.current
      if (!q.length) return

      // Under repeat-one, current track repeats; never prefetch current track
      if (rep === 'one') {
        return
      }

      // Determine dynamic prefetch window (1 on constrained network, 2 on standard)
      const windowSize = getOptimalPrefetchWindow()

      // In shuffle mode, pre-plan the upcoming shuffle track if not already planned
      if (sh && q.length > 1) {
        if (
          nextShuffleIndexRef.current === null ||
          nextShuffleIndexRef.current === idx ||
          nextShuffleIndexRef.current >= q.length ||
          failedTrackIdsRef.current.has(q[nextShuffleIndexRef.current]?.id)
        ) {
          let shuffleCandidates = q
            .map((_, index) => index)
            .filter((index) =>
              index !== idx &&
              !playedShuffleIndicesRef.current.has(index) &&
              !failedTrackIdsRef.current.has(q[index]?.id)
            )
          if (shuffleCandidates.length === 0) {
            shuffleCandidates = q
              .map((_, index) => index)
              .filter((index) => index !== idx && !failedTrackIdsRef.current.has(q[index]?.id))
          }
          if (shuffleCandidates.length > 0) {
            nextShuffleIndexRef.current = shuffleCandidates[Math.floor(Math.random() * shuffleCandidates.length)]
          }
        }
      }

      // Pre-resolve up to 3 upcoming songs in queue (constrained by windowSize)
      const targetIndices: number[] = []
      for (let offset = 1; offset <= 3; offset++) {
        if (targetIndices.length >= windowSize) break
        let targetIdx = idx + offset
        if (targetIdx >= q.length) {
          if (repeatRef.current === 'all') {
            targetIdx = targetIdx % q.length
          } else {
            break
          }
        }
        if (targetIdx !== idx && !targetIndices.includes(targetIdx)) {
          targetIndices.push(targetIdx)
        }
      }

      // If in shuffle mode, override target songs with planned shuffle candidate(s)
      const targetSongs: Song[] = sh && q.length > 1
        ? getUpcomingQueueTracks({
            queue: q,
            currentIndex: idx,
            currentSong: cur,
            shuffle: true,
            repeat: rep,
            plannedShuffleIndex: nextShuffleIndexRef.current,
            failedTrackIds: failedTrackIdsRef.current,
            windowSize,
          })
        : targetIndices.map((targetIdx) => q[targetIdx]).filter((s): s is Song => Boolean(s))

      await Promise.all(
        targetSongs.map(async (targetSong) => {
          if (!targetSong) return

          // Never prefetch active track
          if (cur?.id && targetSong.id === cur.id) return

          // Check local downloads first (offline-ready)
          const downloaded = await offlineRepository.getDownloadedSong(targetSong.id)
          if (downloaded && downloaded.blob) {
            const blobUrl = getOrCreateBlobUrl(targetSong.id, downloaded.blob)
            streamCacheRef.current.set(targetSong.id, {
              url: blobUrl,
              song: downloaded.song || targetSong,
              expiresAt: Date.now() + 24 * 60 * 60 * 1000,
              isLocal: true,
            })
            return
          }

          const cached = streamCacheRef.current.get(targetSong.id)
          if (cached && cached.expiresAt > Date.now()) return

          // When offline, skip remote fetch for undownloaded tracks
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            return
          }

          // If direct downloadUrl is available, cache synchronously
          if (!isPreviewClip(targetSong) && targetSong.downloadUrl?.length) {
            const directUrl = getBestAudioUrl(targetSong)
            if (directUrl && !directUrl.includes('preview.saavncdn.com')) {
              streamCacheRef.current.set(targetSong.id, {
                url: directUrl,
                song: targetSong,
                expiresAt: Date.now() + CACHE_EXPIRY,
              })
              void prefetchManager.resolveTrack(targetSong, { isPrefetch: true }).catch(() => {})
              return
            }
          }

          // Deduplicated prefetch with state tracking, bounded LRU cache, and 429 backoff
          void prefetchManager.prefetchTrack(targetSong, cur?.id).then((playable) => {
            if (playable && playable.url) {
              streamCacheRef.current.set(targetSong.id, {
                url: playable.url,
                song: playable.song,
                expiresAt: playable.expiresAt || Date.now() + CACHE_EXPIRY,
              })
            }
          }).catch(() => {})
        })
      )

      // If near end of queue, prefetch autoplay recommendations
      if (q.length - idx <= 2) {
        void prefetchAutoplaySongs()
      }
    } catch {
      // Silent catch for background prefetch failure
    }
  }, [prefetchAutoplaySongs])

  const loadAndPlay = useCallback(
    async (
      song: Song,
      forceResumeProgress = false,
      pendingQueueContext?: { queue: Song[]; index: number }
    ): Promise<boolean> => {
      const audio = audioRef.current
      if (!audio) return false

      const isCurrentAudioPlaying =
        isPlayingRef.current &&
        !audio.paused &&
        Boolean(currentSongRef.current?.id) &&
        currentSongRef.current?.id !== song.id

      const reqId = ++switchRequestIdRef.current
      pendingSwitchTrackIdRef.current = song.id
      setLoadingSongId(song.id)
      loadingSongIdRef.current = song.id
      setPlaybackStatus('resolving')
      playbackDiagnostics.startSession(song.id, reqId, {
        songName: song.name,
        isCurrentPlaying: isCurrentAudioPlaying,
      })
      performanceTracker.record('AUDIO_SOURCE_REQUEST', { trackId: song.id })

      // Cancel any previous background switch fetch
      if (activeFetchAbortControllerRef.current) {
        activeFetchAbortControllerRef.current.abort()
        activeFetchAbortControllerRef.current = null
      }
      const abortController = new AbortController()
      activeFetchAbortControllerRef.current = abortController

      // 0. Resolve local downloaded blob first so it plays instantly offline or online!
      const downloaded = await getDownload(song.id)
      if (downloaded && downloaded.blob && downloaded.blob.size > 0) {
        console.log(`[Offline] local audio found for ${song.id}`)
        console.log(`[Offline] creating local playback source for ${song.id}`)
        const localBlobUrl = getOrCreateBlobUrl(song.id, downloaded.blob)
        streamCacheRef.current.set(song.id, {
          url: localBlobUrl,
          song: downloaded.song || song,
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
          isLocal: true,
        })
        console.log(`[Offline] playback source resolved for ${song.id}`)
        console.log(`[Player] source = local`)
      } else {
        console.log(`[Offline] local audio missing for ${song.id}`)
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          console.log(`[Player] offline and track not downloaded: ${song.name || song.id}`)
        }
      }

      // 1. FAST-PATH: If audio source is pre-resolved in memory or downloadUrl AND no audio is currently playing (or local blob), transition instantly without pausing!
      const songFailedUrls = failedUrlsForSongRef.current.get(song.id)
      let fast = getFastTrackUrl(song, streamCacheRef.current, songFailedUrls)

      if (fast && (!isCurrentAudioPlaying || fast.url.startsWith('blob:'))) {
        try {
          if (blobUrlRef.current && blobUrlRef.current !== fast.url) {
            if (!Array.from(sessionBlobUrlMap.values()).includes(blobUrlRef.current)) {
              URL.revokeObjectURL(blobUrlRef.current)
            }
            blobUrlRef.current = null
          }
          if (fast.url.startsWith('blob:')) {
            blobUrlRef.current = fast.url
          }

          if (pendingQueueContext) {
            setQueue(pendingQueueContext.queue)
            queueRef.current = pendingQueueContext.queue
            setQueueIndex(pendingQueueContext.index)
            queueIndexRef.current = pendingQueueContext.index
          }

          if (!forceResumeProgress) {
            setProgress(0)
            progressRef.current = 0
          }

          setCurrentSong(fast.resolvedSong)
          currentSongRef.current = fast.resolvedSong
          setDuration(fast.resolvedSong.duration || 0)
          updateMediaSession(fast.resolvedSong)

          if (audio.src !== fast.url) {
            audio.src = fast.url
          }
          audio.loop = repeatRef.current === 'one'
          performanceTracker.record('AUDIO_SOURCE_READY', { trackId: fast.resolvedSong.id, isFast: true })

          if (forceResumeProgress && restoreProgressRef.current > 0) {
            audio.currentTime = restoreProgressRef.current
            restoreProgressRef.current = 0
          } else {
            audio.currentTime = 0
          }
          setPlaybackStatus('loading')
          audio.load()

          if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = 'playing'
          }

          isExplicitlyPausedRef.current = false
          audio.muted = false
          if (audio.volume === 0 && volumeRef.current > 0) {
            audio.volume = volumeRef.current
          }
          console.log('[Player] play() started')
          audioAnalysisService.connect(audio)
          void audioAnalysisService.resume()
          smartMixEngine.recordTrackPlayed(fast.resolvedSong.id)
          const playPromise = audio.play()
          if (playPromise) {
            try {
              await playPromise
            } catch (playErr: unknown) {
              if (playErr instanceof Error && playErr.name === 'AbortError') {
                return false
              }
              throw playErr
            }
          }
          performanceTracker.record('PLAYBACK_START', { trackId: fast.resolvedSong.id })

          setIsPlaying(true)
          isPlayingRef.current = true
          setPlaybackStatus('playing')
          updateDuration(audio, fast.resolvedSong)
          retryCountRef.current = 0
          consecutiveFailuresRef.current = 0
          failedTrackIdsRef.current.clear()
          setLoadingSongId(null)
          loadingSongIdRef.current = null
          pendingSwitchTrackIdRef.current = null
          if (activeFetchAbortControllerRef.current === abortController) {
            activeFetchAbortControllerRef.current = null
          }

          // Immediately pre-resolve next tracks in background without waiting for throttled timers
          void preloadUpcomingTracksRef.current?.()

          const activeId = userRef.current?.id || getEffectiveUserId()
          void addRecentlyPlayed(activeId, fast.resolvedSong).catch(() => {})

          const currentUser = userRef.current
          if (currentUser) {
            recordInteraction({
              userId: currentUser.id,
              trackId: fast.resolvedSong.id,
              eventType: 'play',
              song: fast.resolvedSong,
            })
          }
          return true
        } catch (err: unknown) {
          const isAbort = err instanceof Error && err.name === 'AbortError'
          if (isAbort) {
            setLoadingSongId(null)
            loadingSongIdRef.current = null
            pendingSwitchTrackIdRef.current = null
            if (activeFetchAbortControllerRef.current === abortController) {
              activeFetchAbortControllerRef.current = null
            }
            return false
          }
          console.warn('[Player] Fast-path playback failed, invalidating cache and falling back to fresh resolution:', err)
          if (fast?.url) {
            if (!failedUrlsForSongRef.current.has(song.id)) {
              failedUrlsForSongRef.current.set(song.id, new Set())
            }
            failedUrlsForSongRef.current.get(song.id)?.add(fast.url)
          }
          fast = null
          streamCacheRef.current.delete(song.id)
          prefetchManager.invalidateCache?.(song.id)
        }
      }

      // 2. SLOW-PATH: URL needs to be fetched over network (API lookup)
      // When a new song is clicked, if the current song is currently playing,
      // it MUST CONTINUE PLAYING until the next completes to fetch so that there is no gap or latency!
      try {
        let src = ''
        let resolvedSong = song
        let resolvedBlobUrl: string | null = null

        // 1. Resolve local downloads first (instant, works offline)
        const download = downloaded || (await getDownload(song.id))
        if (download && download.blob && download.blob.size > 0) {
          resolvedBlobUrl = URL.createObjectURL(download.blob)
          src = resolvedBlobUrl
          resolvedSong = download.song
          streamCacheRef.current.set(song.id, {
            url: resolvedBlobUrl,
            song: download.song || song,
            expiresAt: Date.now() + 24 * 60 * 60 * 1000,
            isLocal: true,
          })
          console.log(`[Player] source = local`)
        } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
          console.log(`[Player] offline and track not downloaded: ${song.name || song.id}`)
          throw new Error('Track not available offline')
        } else if (fast) {
          src = fast.url
          resolvedSong = fast.resolvedSong
          console.log(`[Player] source = remote`)
        } else {
          console.log(`[Player] source = remote`)
          const playable = await prefetchManager.resolveTrack(song)
          resolvedSong = playable.song
          src = playable.url
          streamCacheRef.current.set(song.id, {
            url: playable.url,
            song: playable.song,
            expiresAt: playable.expiresAt || Date.now() + CACHE_EXPIRY,
            isLocal: false,
          })
        }

        // Safety check: ensure user hasn't clicked another track while resolving
        if (switchRequestIdRef.current !== reqId) {
          if (resolvedBlobUrl) {
            URL.revokeObjectURL(resolvedBlobUrl)
          }
          return false
        }

        // When a new song is clicked while audio is actively playing,
        // pre-fetch the audio stream in the background while current track continues playing.
        // Once the next completes to fetch, transition seamlessly with 0ms buffering gap!
        if (isCurrentAudioPlaying && !src.startsWith('blob:')) {
          try {
            const fetchPromise = fetch(src, { signal: abortController.signal })
            const timeoutPromise = new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Pre-fetch timeout, streaming directly')), fast ? 15 : 50)
            )
            const res = await Promise.race([fetchPromise, timeoutPromise])
            if (res.ok) {
              const blobPromise = res.blob()
              const blobTimeout = new Promise<Blob>((_, reject) =>
                setTimeout(() => reject(new Error('Blob convert timeout, streaming directly')), 15)
              )
              const blob = await Promise.race([blobPromise, blobTimeout])
              if (switchRequestIdRef.current === reqId) {
                resolvedBlobUrl = URL.createObjectURL(blob)
                src = resolvedBlobUrl
              }
            }
          } catch (fetchErr) {
            if (abortController.signal.aborted || switchRequestIdRef.current !== reqId) {
              return false
            }
            console.warn('[Player] Audio pre-fetch fallback to direct URL:', fetchErr)
          }
        }

        // Seamless atomic switch: update currentSong, audio source, and start playback
        setCurrentSong(resolvedSong)
        currentSongRef.current = resolvedSong
        setDuration(resolvedSong.duration || 0)
        updateMediaSession(resolvedSong)

        if (blobUrlRef.current && blobUrlRef.current !== src) {
          if (!Array.from(sessionBlobUrlMap.values()).includes(blobUrlRef.current)) {
            URL.revokeObjectURL(blobUrlRef.current)
          }
          blobUrlRef.current = null
        }
        if (resolvedBlobUrl) {
          blobUrlRef.current = resolvedBlobUrl
        }

        if (pendingQueueContext) {
          setQueue(pendingQueueContext.queue)
          queueRef.current = pendingQueueContext.queue
          setQueueIndex(pendingQueueContext.index)
          queueIndexRef.current = pendingQueueContext.index
        }

        if (!forceResumeProgress) {
          setProgress(0)
          progressRef.current = 0
        }

        if (audio.src !== src) {
          audio.src = src
        }
        audio.loop = repeatRef.current === 'one'
        performanceTracker.record('AUDIO_SOURCE_READY', { trackId: resolvedSong.id })

        if (forceResumeProgress && restoreProgressRef.current > 0) {
          audio.currentTime = restoreProgressRef.current
          restoreProgressRef.current = 0
        } else {
          audio.currentTime = 0
        }
        setPlaybackStatus('loading')
        audio.load()

        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'playing'
        }

        isExplicitlyPausedRef.current = false
        audio.muted = false
        if (audio.volume === 0 && volumeRef.current > 0) {
          audio.volume = volumeRef.current
        }
        audioAnalysisService.connect(audio)
        void audioAnalysisService.resume()
        smartMixEngine.recordTrackPlayed(resolvedSong.id)
        const playPromise = audio.play()
        if (playPromise) {
          try {
            await playPromise
          } catch (playErr: unknown) {
            if (playErr instanceof Error && playErr.name === 'AbortError') {
              return false
            }
            throw playErr
          }
        }
        performanceTracker.record('PLAYBACK_START', { trackId: resolvedSong.id })

        setIsPlaying(true)
        isPlayingRef.current = true
        setPlaybackStatus('playing')
        updateDuration(audio, resolvedSong)
        retryCountRef.current = 0
        consecutiveFailuresRef.current = 0
        failedTrackIdsRef.current.clear()
        setLoadingSongId(null)
        loadingSongIdRef.current = null
        pendingSwitchTrackIdRef.current = null

        // Immediately pre-resolve next tracks in background without waiting for throttled timers
        void preloadUpcomingTracksRef.current?.()

        const activeId = userRef.current?.id || getEffectiveUserId()
        void addRecentlyPlayed(activeId, resolvedSong).catch((error) => {
          if (!isOfflineError(error)) {
            console.warn('Unable to store recently played song:', error)
          }
        })

        const currentUser = userRef.current
        if (currentUser) {
          recordInteraction({
            userId: currentUser.id,
            trackId: resolvedSong.id,
            eventType: 'play',
            song: resolvedSong,
          })
        }
        return true
      } catch (error: unknown) {
        if (switchRequestIdRef.current !== reqId) {
          return false
        }

        setLoadingSongId(null)
        loadingSongIdRef.current = null
        pendingSwitchTrackIdRef.current = null
        if (activeFetchAbortControllerRef.current === abortController) {
          activeFetchAbortControllerRef.current = null
        }

        const isAbort = error instanceof Error && error.name === 'AbortError'
        if (!isAbort) {
          console.warn('[Player] Unable to play song:', error)
          failedTrackIdsRef.current.add(song.id)

          // If retry count < 1 and audio wasn't already playing, retry once
          if (retryCountRef.current < 1 && !isCurrentAudioPlaying) {
            retryCountRef.current += 1
            console.log(`Retrying stream load (attempt ${retryCountRef.current})...`)
            return loadAndPlayRef.current(song, forceResumeProgress, pendingQueueContext)
          }
        }

        retryCountRef.current = 0

        // If the current song was already playing, DO NOT STOP IT!
        // The current song continues its playback without interruption!
        if (isCurrentAudioPlaying) {
          return false
        }

        setIsPlaying(false)
        isPlayingRef.current = false

        if (!isAbort) {
          console.log('Skipping broken/unavailable track...')
          failedTrackIdsRef.current.add(song.id)
          consecutiveFailuresRef.current += 1
          if (consecutiveFailuresRef.current < 4) {
            void playNextRef.current?.()
          }
        }
        return false
      }
    },
    [updateDuration, updateMediaSession, setDuration, setProgress]
  )

  const playSmartAutoplay = useCallback(async (): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsPlaying(false)
      isPlayingRef.current = false
      return false
    }

    try {
      // If a prefetch is already in flight, wait for it; otherwise initiate
      let recommendations: Song[] = []
      if (autoplayPromiseRef.current) {
        recommendations = await autoplayPromiseRef.current
      } else {
        recommendations = await prefetchAutoplaySongs()
      }

      const q = queueRef.current
      const idx = queueIndexRef.current

      // If queue now has songs after idx, play the next one
      if (q.length > idx + 1) {
        const nextIdx = idx + 1
        setQueueIndex(nextIdx)
        queueIndexRef.current = nextIdx
        return await loadAndPlay(q[nextIdx])
      }

      // If recommendations were obtained, append and play
      if (recommendations.length > 0) {
        const nextQueue = [...q, ...recommendations]
        const cleanQueue = deduplicateSongList(nextQueue).queue
        if (cleanQueue.length > q.length) {
          setQueue(cleanQueue)
          queueRef.current = cleanQueue
          const nextIdx = idx + 1 < cleanQueue.length ? idx + 1 : 0
          setQueueIndex(nextIdx)
          queueIndexRef.current = nextIdx
          return await loadAndPlay(cleanQueue[nextIdx])
        }
      }

      setIsPlaying(false)
      isPlayingRef.current = false
      return false
    } catch (error) {
      console.warn('Unable to autoplay smart recommendation:', error)
      setIsPlaying(false)
      isPlayingRef.current = false
      return false
    }
  }, [loadAndPlay, prefetchAutoplaySongs])

  const playNextInternal = useCallback(async (isFromEnded = false) => {
    if (isAdvancingRef.current) {
      console.log('[HeartTune LockScreen] Already advancing, ignoring concurrent next invocation')
      return
    }
    isAdvancingRef.current = true
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'playing'
    }
    
    const audio = audioRef.current
    const q = queueRef.current
    const idx = queueIndexRef.current
    const sh = shuffleRef.current
    const rep = repeatRef.current
    const currentUser = userRef.current
    const currentTrack = currentSongRef.current

    console.log('[HeartTune LockScreen] playNextInternal triggered', {
      isFromEnded,
      currentTrack: currentTrack?.name,
      currentIndex: idx,
      queueLength: q.length,
      shuffle: sh,
      repeat: rep,
      audioPaused: audio?.paused,
      audioEnded: audio?.ended,
      visibilityState: typeof document !== 'undefined' ? document.visibilityState : 'unknown',
      mediaSessionPlaybackState: typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession.playbackState : 'unknown',
    })

    try {
      if (!isFromEnded && currentUser?.id && currentTrack && progressRef.current < (currentTrack.duration || 1) * 0.8) {
        recordInteraction({
          userId: currentUser.id,
          trackId: currentTrack.id,
          eventType: 'skip',
          song: currentTrack,
        })
      }

      if (!isFromEnded && currentTrack?.id && progressRef.current < 30) {
        smartMixEngine.recordTrackSkip(currentTrack.id)
      }

      // CASE 1: Empty queue
      if (!q.length) {
        console.log('[HeartTune LockScreen] Empty queue, attempting smart autoplay')
        await playSmartAutoplay()
        return
      }

      // CASE 2: Single track in queue
      if (q.length === 1) {
        if (rep === 'all' || rep === 'one') {
          console.log('[HeartTune LockScreen] Single track queue with repeat: replaying track')
          if (audio) {
            audio.currentTime = 0
            setProgress(0)
            progressRef.current = 0
            setIsPlaying(true)
            isPlayingRef.current = true
            if ('mediaSession' in navigator) {
              navigator.mediaSession.playbackState = 'playing'
              if (navigator.mediaSession.setPositionState && Number.isFinite(audio.duration) && audio.duration > 0) {
                try {
                  navigator.mediaSession.setPositionState({
                    duration: audio.duration,
                    playbackRate: audio.playbackRate || 1,
                    position: 0,
                  })
                } catch {
                  // Ignore mediaSession position errors
                }
              }
            }
            try {
              const playPromise = audio.play()
              if (playPromise) await playPromise
            } catch (err) {
              console.error('[HeartTune LockScreen] Single track repeat play() error:', err)
            }
          }
          return
        } else {
          console.log('[HeartTune LockScreen] Single track queue ended with repeat OFF: continuing with Smart Autoplay')
          await playSmartAutoplay()
          return
        }
      }

      const attemptedIndexes = new Set<number>()
      let nextIdx = idx

      while (attemptedIndexes.size < q.length) {
        if (sh && q.length > 1) {
          if (
            nextShuffleIndexRef.current !== null &&
            nextShuffleIndexRef.current !== idx &&
            nextShuffleIndexRef.current < q.length &&
            !attemptedIndexes.has(nextShuffleIndexRef.current) &&
            !failedTrackIdsRef.current.has(q[nextShuffleIndexRef.current]?.id)
          ) {
            nextIdx = nextShuffleIndexRef.current
            nextShuffleIndexRef.current = null
          } else {
            // Find unplayed candidates in this shuffle cycle
            let unplayedCandidates = q
              .map((_, index) => index)
              .filter(
                (index) =>
                  index !== idx &&
                  !playedShuffleIndicesRef.current.has(index) &&
                  !attemptedIndexes.has(index) &&
                  !failedTrackIdsRef.current.has(q[index]?.id)
              )

            // If all tracks in queue have been played in this shuffle cycle
            if (!unplayedCandidates.length) {
              if (rep === 'all') {
                playedShuffleIndicesRef.current.clear()
                playedShuffleIndicesRef.current.add(idx)
                unplayedCandidates = q
                  .map((_, index) => index)
                  .filter(
                    (index) =>
                      index !== idx &&
                      !attemptedIndexes.has(index) &&
                      !failedTrackIdsRef.current.has(q[index]?.id)
                  )
              } else if (smartMixEngine.getIsEnabled()) {
                console.log('[HeartTune LockScreen] Shuffle completed all tracks: Continuing with Smart Mix')
                await playSmartAutoplay()
                return
              } else {
                console.log('[HeartTune LockScreen] Shuffle completed all tracks with repeat OFF: stopping')
                break
              }
            }

            if (!unplayedCandidates.length) break
            nextIdx = unplayedCandidates[Math.floor(Math.random() * unplayedCandidates.length)]
            nextShuffleIndexRef.current = null
          }
        } else {
          nextIdx += 1

          if (nextIdx >= q.length) {
            if (rep === 'all') {
              nextIdx = 0
            } else if (smartMixEngine.getIsEnabled()) {
              console.log('[HeartTune LockScreen] Reached end of queue: Continuing the vibe with Smart Mix')
              await playSmartAutoplay()
              return
            } else {
              // End of queue reached with repeat OFF: normal stop
              console.log('[HeartTune LockScreen] Reached end of queue with repeat OFF: stopping playback')
              break
            }
          }

          if (attemptedIndexes.has(nextIdx)) break
          if (failedTrackIdsRef.current.has(q[nextIdx].id)) {
            attemptedIndexes.add(nextIdx)
            continue
          }
        }

        attemptedIndexes.add(nextIdx)
        if (sh && idx >= 0 && idx !== nextIdx) {
          shuffleHistoryRef.current.push(idx)
          playedShuffleIndicesRef.current.add(nextIdx)
        }
        const nextSong = q[nextIdx]
        if (!nextSong) break

        console.log('[HeartTune LockScreen] Next track selected from queue', {
          nextIndex: nextIdx,
          songName: nextSong.name,
          songId: nextSong.id,
        })

        // Check local download first so offline downloaded tracks transition synchronously on fast path
        const downloaded = await offlineRepository.getDownloadedSong(nextSong.id)
        if (downloaded && downloaded.blob && downloaded.blob.size > 0) {
          console.log('[Offline] local audio found for', nextSong.id)
          console.log('[Offline] creating local playback source for', nextSong.id)
          const blobUrl = getOrCreateBlobUrl(nextSong.id, downloaded.blob)
          streamCacheRef.current.set(nextSong.id, {
            url: blobUrl,
            song: downloaded.song || nextSong,
            expiresAt: Date.now() + 24 * 60 * 60 * 1000,
            isLocal: true,
          })
          console.log('[Offline] playback source resolved for', nextSong.id)
          console.log('[Player] source = local')
        }

        // When offline, if the track is NOT downloaded, skip it! (Requirement 16)
        const isOffline = typeof navigator !== 'undefined' && !navigator.onLine
        if (isOffline && (!downloaded || !downloaded.blob)) {
          console.log('[Player] Skipping unplayable track while offline / unavailable:', nextSong.name)
          failedTrackIdsRef.current.add(nextSong.id)
          consecutiveFailuresRef.current += 1
          if (consecutiveFailuresRef.current >= 4) {
            setIsPlaying(false)
            isPlayingRef.current = false
            if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
            return
          }
          continue
        }

        // FAST-PATH: If audio source is pre-resolved in memory or downloadUrl, transition instantly without pausing!
        const fast = getFastTrackUrl(nextSong, streamCacheRef.current)
        const failedForSong = failedUrlsForSongRef.current.get(nextSong.id)
        const activeFast = (fast && failedForSong?.has(fast.url)
          ? getFastTrackUrl(nextSong, streamCacheRef.current, failedForSong)
          : fast) || fast

        if (activeFast && audio) {
          try {
            console.log('[Player] next track resolved:', activeFast.resolvedSong.name)
            console.log(`[Player] next source = ${activeFast.url.startsWith('blob:') ? 'local' : 'remote'}`)
            console.log('[HeartTune LockScreen] Executing synchronous fast-path transition for:', activeFast.resolvedSong.name)

            if (blobUrlRef.current && blobUrlRef.current !== activeFast.url) {
              if (!Array.from(sessionBlobUrlMap.values()).includes(blobUrlRef.current)) {
                URL.revokeObjectURL(blobUrlRef.current)
              }
              blobUrlRef.current = null
            }
            if (activeFast.url.startsWith('blob:')) {
              blobUrlRef.current = activeFast.url
            }

            // Update state and authoritative refs BEFORE starting audio
            setQueueIndex(nextIdx)
            queueIndexRef.current = nextIdx
            setCurrentSong(activeFast.resolvedSong)
            currentSongRef.current = activeFast.resolvedSong
            setProgress(0)
            progressRef.current = 0
            setDuration(activeFast.resolvedSong.duration || 0)
            setIsPlaying(true)
            isPlayingRef.current = true
            isExplicitlyPausedRef.current = false
            updateMediaSession(activeFast.resolvedSong)

            // Persist immediately so background state is never overwritten
            saveQueueStateSafely(userRef.current?.id, {
              currentSong: activeFast.resolvedSong,
              queue: q,
              queueIndex: nextIdx,
              progress: 0,
              shuffle: sh,
              repeat: rep,
            })

            // Assign source and load into audio pipeline
            if (audio.src !== activeFast.url) {
              audio.src = activeFast.url
            }
            audio.loop = repeatRef.current === 'one'
            audio.currentTime = 0
            audio.load()

            if ('mediaSession' in navigator) {
              navigator.mediaSession.playbackState = 'playing'
              if (navigator.mediaSession.setPositionState && Number.isFinite(activeFast.resolvedSong.duration) && activeFast.resolvedSong.duration > 0) {
                try {
                  navigator.mediaSession.setPositionState({
                    duration: activeFast.resolvedSong.duration,
                    playbackRate: audio.playbackRate || 1,
                    position: 0,
                  })
                } catch {
                  // Ignore mediaSession position errors
                }
              }
            }

            audio.muted = false
            if (audio.volume === 0 && volumeRef.current > 0) {
              audio.volume = volumeRef.current
            }
            audioAnalysisService.connect(audio)
            void audioAnalysisService.resume()
            smartMixEngine.recordTrackPlayed(activeFast.resolvedSong.id)

            console.log('[Player] play() started')
            console.log('[HeartTune LockScreen] Calling audio.play() on fast path')
            const playPromise = audio.play()
            if (playPromise) {
              try {
                await playPromise
              } catch (playErr: unknown) {
                if (playErr instanceof Error && playErr.name === 'AbortError') {
                  return
                }
                throw playErr
              }
            }
            console.log('[HeartTune LockScreen] audio.play() resolved successfully on fast path!')

            consecutiveFailuresRef.current = 0
            failedTrackIdsRef.current.clear()

            // Preload subsequent tracks in the background immediately
            void preloadUpcomingTracks()

            const activeId = currentUser?.id || getEffectiveUserId()
            void addRecentlyPlayed(activeId, activeFast.resolvedSong).catch(() => {})
            return
          } catch (err: unknown) {
            const isAbort = err instanceof Error && err.name === 'AbortError'
            if (isAbort) {
              if (isPlayingRef.current && !isExplicitlyPausedRef.current && audio.paused) {
                setTimeout(() => {
                  if (isPlayingRef.current && !isExplicitlyPausedRef.current && audio.paused) {
                    void audio.play().catch(() => {})
                  }
                }, 50)
              }
              return
            }

            console.warn('[HeartTune LockScreen] Fast-path playback failed, trying next candidate:', err)
            failedTrackIdsRef.current.add(nextSong.id)
            consecutiveFailuresRef.current += 1
            if (consecutiveFailuresRef.current >= 4) {
              setIsPlaying(false)
              isPlayingRef.current = false
              if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
              return
            }
            continue
          }
        }

        // SLOW-PATH (Fallback if not yet pre-resolved in fast cache)
        console.log('[HeartTune LockScreen] Falling back to slow path resolution for:', nextSong.name)
        setQueueIndex(nextIdx)
        queueIndexRef.current = nextIdx
        const played = await loadAndPlay(nextSong)
        if (played) {
          consecutiveFailuresRef.current = 0
          failedTrackIdsRef.current.clear()
          return
        } else {
          failedTrackIdsRef.current.add(nextSong.id)
          consecutiveFailuresRef.current += 1
          if (consecutiveFailuresRef.current >= 4) {
            setIsPlaying(false)
            isPlayingRef.current = false
            if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
            return
          }
        }
      }

      // If loop exited without playing a track
      if (rep === 'off') {
        console.log('[HeartTune LockScreen] Queue ended and repeat is OFF: stopping playback cleanly')
        setIsPlaying(false)
        isPlayingRef.current = false
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
        return
      }

      if (rep === 'all' && q.length > 0) {
        console.log('[HeartTune LockScreen] Queue ended and repeat is ALL: looping back to start of queue')
        const targetIdx = sh && q.length > 1 ? Math.floor(Math.random() * q.length) : 0
        const track = q[targetIdx]
        if (track) {
          setQueueIndex(targetIdx)
          queueIndexRef.current = targetIdx
          await loadAndPlay(track, false, { queue: q, index: targetIdx })
          return
        }
      }

      // Queue exhausted under repeat off / autoplay
      await playSmartAutoplay()
    } finally {
      isAdvancingRef.current = false
    }
  }, [loadAndPlay, playSmartAutoplay, preloadUpcomingTracks, setDuration, setProgress, updateMediaSession])

  // Callbacks
  const togglePlay = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    if (!currentSong) return
    
    if (!audio.paused) {
      isExplicitlyPausedRef.current = true
      audio.pause()
    } else {
      isExplicitlyPausedRef.current = false
      audio.muted = false
      if (audio.volume === 0 && volumeRef.current > 0) {
        audio.volume = volumeRef.current
      }
      if (!audio.src || audio.src === window.location.href) {
        void loadAndPlay(currentSong, true)
      } else {
        void audio.play().catch(() => {})
      }
    }
  }, [currentSong, loadAndPlay])

  const playPrev = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.currentTime > 3) {
      audio.currentTime = 0
      return
    }
    const q = queueRef.current
    const idx = queueIndexRef.current
    if (!q.length) return
    const sh = shuffleRef.current
    let prevIdx: number
    if (sh && shuffleHistoryRef.current.length > 0) {
      prevIdx = shuffleHistoryRef.current.pop()!
      if (prevIdx < 0 || prevIdx >= q.length) {
        prevIdx = idx - 1 < 0 ? (repeatRef.current === 'all' ? q.length - 1 : 0) : idx - 1
      }
    } else {
      prevIdx = idx - 1
      if (prevIdx < 0) prevIdx = repeatRef.current === 'all' ? q.length - 1 : 0
    }
    playedShuffleIndicesRef.current.add(prevIdx)
    const targetSong = q[prevIdx]
    if (!targetSong) return

    setQueueIndex(prevIdx)
    queueIndexRef.current = prevIdx

    isExplicitlyPausedRef.current = false
    void loadAndPlay(targetSong, false, { queue: q, index: prevIdx })
  }, [loadAndPlay])

  const seek = useCallback((time: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = time
      setProgress(time)
      progressRef.current = time
      
      // Update media session position
      if ('mediaSession' in navigator && navigator.mediaSession.setPositionState && Number.isFinite(audioRef.current.duration)) {
        try {
          navigator.mediaSession.setPositionState({
            duration: audioRef.current.duration,
            playbackRate: audioRef.current.playbackRate,
            position: time
          })
        } catch {
          // Ignore media session position state errors
        }
      }
    }
  }, [setProgress])

  // Assign functions to stable refs for Media Session handlers and callbacks
  useEffect(() => {
    togglePlayRef.current = togglePlay
    playPrevRef.current = playPrev
    seekRef.current = seek
    playNextRef.current = playNextInternal
    preloadUpcomingTracksRef.current = preloadUpcomingTracks
    loadAndPlayRef.current = loadAndPlay
  }, [togglePlay, playPrev, seek, playNextInternal, preloadUpcomingTracks, loadAndPlay])

  // Media Session Setup (mounted once)
  useEffect(() => {
    if ('mediaSession' in navigator) {
      const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        try {
          navigator.mediaSession.setActionHandler(action, handler)
        } catch {
          // Action not supported in this browser
        }
      }

      setHandler('play', () => {
        isExplicitlyPausedRef.current = false
        const audio = audioRef.current
        if (audio && audio.paused) {
          void audio.play().catch(() => {})
        } else {
          togglePlayRef.current()
        }
        setIsPlaying(true)
        isPlayingRef.current = true
        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'playing'
        }
      })
      setHandler('pause', () => {
        isExplicitlyPausedRef.current = true
        const audio = audioRef.current
        if (audio && !audio.paused) {
          audio.pause()
        } else {
          togglePlayRef.current()
        }
        setIsPlaying(false)
        isPlayingRef.current = false
        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'paused'
        }
      })
      setHandler('previoustrack', () => playPrevRef.current())
      setHandler('nexttrack', () => { void playNextRef.current?.(false) })
      setHandler('seekto', (details) => {
        if (details.seekTime !== undefined) seekRef.current(details.seekTime)
      })
      setHandler('seekbackward', (details) => {
        const offset = details.seekOffset || 10
        const audio = audioRef.current
        if (audio) seekRef.current(Math.max(0, audio.currentTime - offset))
      })
      setHandler('seekforward', (details) => {
        const offset = details.seekOffset || 10
        const audio = audioRef.current
        if (audio) seekRef.current(Math.min(audio.duration || Infinity, audio.currentTime + offset))
      })
      setHandler('stop', () => {
        isExplicitlyPausedRef.current = true
        const audio = audioRef.current
        if (audio && !audio.paused) {
          audio.pause()
        } else {
          togglePlayRef.current()
        }
        setIsPlaying(false)
        isPlayingRef.current = false
        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'paused'
        }
      })
    }
    return () => {
      if ('mediaSession' in navigator) {
        const clearHandler = (action: MediaSessionAction) => {
          try {
            navigator.mediaSession.setActionHandler(action, null)
          } catch {
            // Action not supported or cannot be cleared
          }
        }
        clearHandler('play')
        clearHandler('pause')
        clearHandler('stop')
        clearHandler('previoustrack')
        clearHandler('nexttrack')
        clearHandler('seekto')
        clearHandler('seekbackward')
        clearHandler('seekforward')
      }
    }
  }, [])

  // Persistent reference-stable event listeners on audio element
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    // Ensure audio starts unmuted with active volume and preload
    audio.muted = false
    audio.volume = typeof volumeRef.current === 'number' && volumeRef.current > 0 ? volumeRef.current : 0.8
    audio.preload = 'auto'
    audio.loop = repeatRef.current === 'one'
    try {
      // @ts-expect-error - webkit-playsinline for iOS Safari
      audio.playsInline = true
      audio.setAttribute?.('playsinline', 'true')
      audio.setAttribute?.('webkit-playsinline', 'true')
    } catch {
      // Ignore unsupported attribute errors on legacy environments
    }
    try {
      audio.style.position = 'fixed'
      audio.style.bottom = '0'
      audio.style.left = '0'
      audio.style.width = '1px'
      audio.style.height = '1px'
      audio.style.opacity = '0.001'
      audio.style.pointerEvents = 'none'
      audio.style.zIndex = '-100'
    } catch {
      // Ignore style assignment errors on legacy environments
    }

    const updateMediaPositionState = () => {
      if (
        'mediaSession' in navigator &&
        navigator.mediaSession.setPositionState &&
        audio &&
        Number.isFinite(audio.duration) &&
        audio.duration > 0
      ) {
        try {
          navigator.mediaSession.setPositionState({
            duration: audio.duration,
            playbackRate: audio.playbackRate || 1,
            position: Math.min(audio.currentTime, audio.duration),
          })
        } catch {
          // Ignore media session position state errors
        }
      }
    }

    const onPlayEvent = () => {
      isExplicitlyPausedRef.current = false
      if (audio) {
        audio.muted = false
        if (audio.volume === 0 && volumeRef.current > 0) {
          audio.volume = volumeRef.current
        }
      }
      setIsPlaying(true)
      isPlayingRef.current = true
      if (audio) {
        audioAnalysisService.connect(audio)
        void audioAnalysisService.resume()
      }
      if (currentSongRef.current?.id) {
        smartMixEngine.recordTrackPlayed(currentSongRef.current.id)
      }
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing'
        if (currentSongRef.current) {
          updateMediaSession(currentSongRef.current)
        }
      }
      updateMediaPositionState()
      startProgressLoop()
    }

    let progressRafId: number | null = null

    const tickProgress = () => {
      if (audio && !audio.paused && !audio.seeking) {
        const now = audio.currentTime
        if (Math.abs(now - progressRef.current) >= 0.04) {
          progressRef.current = now
          playerProgressStore.update(now, durationRef.current)
        }
      }
      if (isPlayingRef.current && audio && !audio.paused) {
        progressRafId = requestAnimationFrame(tickProgress)
      } else {
        progressRafId = null
      }
    }

    const startProgressLoop = () => {
      if (progressRafId !== null) return
      progressRafId = requestAnimationFrame(tickProgress)
    }

    const stopProgressLoop = () => {
      if (progressRafId !== null) {
        cancelAnimationFrame(progressRafId)
        progressRafId = null
      }
    }

    const onPauseEvent = () => {
      // If advancing to next track or audio has reached ended, do not trigger transient recovery
      if (isAdvancingRef.current || (audio && audio.ended)) {
        return
      }

      // If the user intentionally commanded a pause (via UI or lock screen):
      if (isExplicitlyPausedRef.current) {
        stopProgressLoop()
        setIsPlaying(false)
        isPlayingRef.current = false
        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'paused'
        }
        updateMediaPositionState()
        return
      }

      // If the pause was NOT initiated by the user (e.g. Android screen lock transient focus loss,
      // lock screen click sound, or phone call / notification interrupt):
      // Keep isPlayingRef.current = true and mediaSession.playbackState = 'playing'
      // so Android OS knows this is an active media session and does NOT kill the process.
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing'
      }

      // Schedule transient pause recovery across multiple phased attempts
      // to guarantee playback resumes after lock screen click sound, notification, or temporary buffer dip.
      const retryDelays = [150, 400, 800, 1500, 3000, 5000]
      retryDelays.forEach((delay) => {
        setTimeout(() => {
          if (
            !isAdvancingRef.current &&
            !isExplicitlyPausedRef.current &&
            audio.paused &&
            !audio.ended &&
            isPlayingRef.current
          ) {
            const resumePromise = audio.play()
            if (resumePromise) {
              resumePromise.catch((err) => {
                console.log(`[HeartTune Audio] Transient pause recovery at ${delay}ms deferred:`, err?.name)
              })
            }
          }
        }, delay)
      })
    }

    let lastSavedTime = 0
    let lastPositionUpdateTime = 0
    let lastPrefetchWatchdogTime = 0
    const onTime = () => {
      setProgress(audio.currentTime)
      progressRef.current = audio.currentTime

      const now = audio.currentTime
      const durationVal = audio.duration || currentSongRef.current?.duration || 0

      // If repeat is 'one', native audio.loop wraps seamlessly to start without 'ended' event
      if (repeatRef.current === 'one' && lastPositionUpdateTime > 5 && durationVal > 10 && lastPositionUpdateTime >= durationVal - 2 && now < 2) {
        console.log('[HeartTune Audio] Native audio.loop completed a cycle')
        const currentUser = userRef.current
        const currentTrack = currentSongRef.current
        if (currentUser?.id && currentTrack) {
          recordInteraction({
            userId: currentUser.id,
            trackId: currentTrack.id,
            eventType: 'complete',
            song: currentTrack,
          })
        }
      }
      if (Math.abs(now - lastSavedTime) > 3) {
        lastSavedTime = now
        saveQueueStateSafely(userRef.current?.id, {
          currentSong: currentSongRef.current,
          queue: queueRef.current,
          queueIndex: queueIndexRef.current,
          progress: now,
          shuffle: shuffleRef.current,
          repeat: repeatRef.current,
        })

        if (currentSongRef.current) {
          void updatePlaybackPosition(currentSongRef.current.id, now)
        }
      }

      if (Math.abs(now - lastPositionUpdateTime) >= 2) {
        lastPositionUpdateTime = now
        updateMediaPositionState()
      }

      // Predictive lock-screen prefetch watchdog:
      // While audio plays (including with phone locked or screen off),
      // ensure the upcoming track is pre-resolved in memory so next-track playback never stalls.
      if (now > 5 && (lastPrefetchWatchdogTime === 0 || now - lastPrefetchWatchdogTime >= 8)) {
        lastPrefetchWatchdogTime = now
        const q = queueRef.current
        const curIdx = queueIndexRef.current
        const rep = repeatRef.current
        const sh = shuffleRef.current
        if (q.length > 0 && rep !== 'one') {
          const nextTargetIdx =
            sh && q.length > 1 && nextShuffleIndexRef.current !== null
              ? nextShuffleIndexRef.current
              : (curIdx + 1) % q.length
          const candidate = q[nextTargetIdx]
          if (candidate?.id && candidate.id !== currentSongRef.current?.id) {
            const hasFast = getFastTrackUrl(candidate, streamCacheRef.current)
            if (!hasFast) {
              void preloadUpcomingTracksRef.current?.()
            }
          }
        }
        // If nearing end of queue, prefetch autoplay recommendations ahead of time
        if (q.length > 0 && q.length - curIdx <= 2) {
          void prefetchAutoplaySongs()
        }
      }
    }
    
    const onLoadStart = () => {
      playbackDiagnostics.recordMediaEvent('loadstart', audio)
      setPlaybackStatus('loading')
    }

    const onDuration = () => {
      playbackDiagnostics.recordMediaEvent('loadedmetadata', audio)
      if (audio && currentSongRef.current) {
        setDuration(getSongDuration(currentSongRef.current, audio.duration))
        updateMediaPositionState()
      }
    }

    let stallRecoveryTimer: ReturnType<typeof setTimeout> | null = null
    let consecutiveStalls = 0

    const triggerBufferRecovery = () => {
      isBufferingRef.current = true
      setPlaybackStatus('buffering')
      if (!audio || !isPlayingRef.current || isExplicitlyPausedRef.current) return
      if (stallRecoveryTimer) return

      stallRecoveryTimer = setTimeout(() => {
        stallRecoveryTimer = null
        if (!audio || !isPlayingRef.current || isExplicitlyPausedRef.current) return

        // If audio paused itself during buffering, attempt resuming
        if (audio.paused && !audio.ended) {
          console.log('[HeartTune Audio] Attempting playback resumption from buffer stall')
          void audio.play().catch(() => {})
        }

        // Check if stream is still stuck at readyState < 3 after 3.5 seconds
        if (audio.readyState < 3 && isPlayingRef.current && !isExplicitlyPausedRef.current && !audio.ended) {
          consecutiveStalls += 1
          console.warn(`[HeartTune Audio] Stream stalled at ${audio.currentTime}s (attempt #${consecutiveStalls})`)

          if (consecutiveStalls <= 2) {
            // Nudge playback position slightly forward to break decoder deadlocks
            const pos = audio.currentTime
            if (pos > 0) {
              audio.currentTime = pos + 0.1
              void audio.play().catch(() => {})
            }
          } else if (consecutiveStalls === 3) {
            // Re-connect stream at current position
            const pos = audio.currentTime
            const src = audio.src
            if (src) {
              console.log('[HeartTune Audio] Reconnecting audio stream at position', pos)
              audio.src = src
              audio.load()
              if (pos > 0) audio.currentTime = pos
              void audio.play().catch(() => {})
            }
          } else {
            // After repeated stalls, fall back to alternative quality stream
            consecutiveStalls = 0
            onError()
          }
        }
      }, 3500)
    }

    const onWaiting = () => {
      // Audio buffering. Keep mediaSession.playbackState playing so OS does not discard session.
      if ('mediaSession' in navigator && isPlayingRef.current) {
        navigator.mediaSession.playbackState = 'playing'
      }
      setPlaybackStatus('buffering')
      playbackDiagnostics.recordMediaEvent('waiting', audio)
      playbackDiagnostics.recordBufferingStart()
      triggerBufferRecovery()
    }

    const onStalled = () => {
      // Media stream data stalled temporarily. Keep mediaSession.playbackState playing.
      if ('mediaSession' in navigator && isPlayingRef.current) {
        navigator.mediaSession.playbackState = 'playing'
      }
      setPlaybackStatus('buffering')
      playbackDiagnostics.recordMediaEvent('stalled', audio)
      triggerBufferRecovery()
    }

    const onSuspend = () => {
      playbackDiagnostics.recordMediaEvent('suspend', audio)
    }

    const onProgress = () => {
      playbackDiagnostics.recordMediaEvent('progress', audio)
      if (audio && audio.buffered && audio.buffered.length > 0) {
        const pos = audio.currentTime
        for (let i = 0; i < audio.buffered.length; i++) {
          if (audio.buffered.start(i) <= pos && audio.buffered.end(i) > pos + 1) {
            consecutiveStalls = 0
            break
          }
        }
      }
    }

    const onCanPlay = () => {
      isBufferingRef.current = false
      consecutiveStalls = 0
      if (stallRecoveryTimer) {
        clearTimeout(stallRecoveryTimer)
        stallRecoveryTimer = null
      }
      playbackDiagnostics.recordMediaEvent('canplay', audio)
      playbackDiagnostics.recordBufferingEnd()
      if (audio && audio.paused && isPlayingRef.current && !isExplicitlyPausedRef.current && !audio.ended) {
        console.log('[HeartTune Audio] canplay fired, resuming stalled audio playback')
        void audio.play().catch(() => {})
      }
    }

    const onPlaying = () => {
      isBufferingRef.current = false
      consecutiveStalls = 0
      if (stallRecoveryTimer) {
        clearTimeout(stallRecoveryTimer)
        stallRecoveryTimer = null
      }
      setIsPlaying(true)
      isPlayingRef.current = true
      setPlaybackStatus('playing')
      playbackDiagnostics.recordMediaEvent('playing', audio)
      playbackDiagnostics.recordBufferingEnd()
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing'
      }
      startProgressLoop()
    }

    const onSeeking = () => {
      playbackDiagnostics.recordMediaEvent('seeking', audio)
    }

    const onSeeked = () => {
      playbackDiagnostics.recordMediaEvent('seeked', audio)
      updateMediaPositionState()
    }

    const onEmptied = () => {
      playbackDiagnostics.recordMediaEvent('emptied', audio)
      if (!currentSongRef.current) {
        setPlaybackStatus('idle')
      }
    }

    const onAbort = () => {
      playbackDiagnostics.recordMediaEvent('abort', audio)
    }
    
    const onEnd = () => {
      console.log('[Player] track ended')
      console.log('[Player] Audio track ended, advancing to next track.')
      const currentTrack = currentSongRef.current
      const currentIdx = queueIndexRef.current
      const currentQ = queueRef.current
      const rep = repeatRef.current
      const sh = shuffleRef.current

      setPlaybackStatus('ended')
      playbackDiagnostics.recordMediaEvent('ended', audio)

      console.log('[HeartTune LockScreen] TRACK_ENDED event fired', {
        currentTrack: currentTrack?.name,
        currentIndex: currentIdx,
        queueLength: currentQ.length,
        shuffle: sh,
        repeat: rep,
        audioPaused: audio?.paused,
        audioEnded: audio?.ended,
        visibilityState: typeof document !== 'undefined' ? document.visibilityState : 'unknown',
        mediaSessionPlaybackState: typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession.playbackState : 'unknown',
      })

      const currentUser = userRef.current
      if (currentUser?.id && currentTrack) {
        recordInteraction({
          userId: currentUser.id,
          trackId: currentTrack.id,
          eventType: 'complete',
          song: currentTrack,
        })
      }
      if (rep === 'one' && currentTrack) {
        if (audio) {
          console.log('[HeartTune LockScreen] Repeat ONE: restarting same track', currentTrack.name)
          audio.currentTime = 0
          void audio.play().catch((err) => {
            console.warn('[Player] Repeat one play error:', err)
          })
          setProgress(0)
          progressRef.current = 0
          setIsPlaying(true)
          isPlayingRef.current = true
          isExplicitlyPausedRef.current = false
          setPlaybackStatus('playing')
          if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = 'playing'
          }
          updateMediaPositionState()
        }
        return
      } else {
        void playNextRef.current?.(true)
      }
    }
    
    const onError = () => {
      const activeSong = currentSongRef.current
      const failedSrc = audio?.src || ''
      const mediaErr = audio?.error || null
      playbackDiagnostics.recordError('audio_element_error', mediaErr ? `${mediaErr.code}: ${mediaErr.message}` : 'Audio element error', mediaErr)
      console.warn('[Player] Audio element error encountered for:', activeSong?.name, 'Source:', playbackDiagnostics.sanitizeUrl(failedSrc), 'Error code:', mediaErr?.code)

      // Guard: Deduplicate simultaneous recovery attempts
      if (isRecoveringStreamRef.current) {
        console.log('[Player] Recovery attempt already in flight, avoiding duplicate trigger')
        return
      }
      isRecoveringStreamRef.current = true

      try {
        if (activeSong) {
          // Record this specific URL as failed for this song
          if (failedSrc) {
            let failedSet = failedUrlsForSongRef.current.get(activeSong.id)
            if (!failedSet) {
              failedSet = new Set()
              failedUrlsForSongRef.current.set(activeSong.id, failedSet)
            }
            failedSet.add(failedSrc)
          }

          // Invalidate current stream cache entry
          streamCacheRef.current.delete(activeSong.id)
          prefetchManager.invalidateCache?.(activeSong.id)

          // Capture current playback position to resume seamlessly from where it stopped
          const currentPos = audio && Number.isFinite(audio.currentTime) && audio.currentTime > 0
            ? audio.currentTime
            : progressRef.current
          if (currentPos > 0) {
            restoreProgressRef.current = currentPos
          }

          // Check if this song has another candidate quality stream that hasn't failed yet
          const failedSet = failedUrlsForSongRef.current.get(activeSong.id)
          const nextUrl = getBestAudioUrl(activeSong, failedSet)

          if (nextUrl && nextUrl !== failedSrc && !nextUrl.includes('preview.saavncdn.com')) {
            console.log(`[Player] Quality fallback for "${activeSong.name}": switching to alternative stream ${playbackDiagnostics.sanitizeUrl(nextUrl)}`)
            playbackDiagnostics.recordRecoveryAttempt(retryCountRef.current + 1, 'quality_fallback', {
              nextUrl: playbackDiagnostics.sanitizeUrl(nextUrl),
              resumePos: currentPos,
            })
            setPlaybackStatus('loading')
            streamCacheRef.current.set(activeSong.id, {
              url: nextUrl,
              song: activeSong,
              expiresAt: Date.now() + CACHE_EXPIRY,
              isLocal: false,
            })
            if (audio) {
              audio.src = nextUrl
              audio.load()
              if (currentPos > 0) {
                audio.currentTime = currentPos
              }
              void audio.play().then(() => {
                isRecoveringStreamRef.current = false
                consecutiveFailuresRef.current = 0
                setPlaybackStatus('playing')
              }).catch((playErr) => {
                isRecoveringStreamRef.current = false
                console.warn('[Player] Quality fallback play() deferred:', playErr)
              })
              return
            }
          }

          // If all direct qualities for this song have failed, try a fresh re-resolution up to 2 times
          if (retryCountRef.current < 2) {
            retryCountRef.current += 1
            console.log(`[Player] Retrying stream load with fresh resolution for: ${activeSong.name} (attempt ${retryCountRef.current})`)
            playbackDiagnostics.recordRecoveryAttempt(retryCountRef.current, 'fresh_resolution')
            setPlaybackStatus('resolving')
            void loadAndPlayRef.current(activeSong, true).finally(() => {
              isRecoveringStreamRef.current = false
            })
            return
          }

          failedTrackIdsRef.current.add(activeSong.id)
        }

        consecutiveFailuresRef.current += 1
        stopProgressLoop()
        isRecoveringStreamRef.current = false
        if (consecutiveFailuresRef.current < 5) {
          console.log('[Player] Advancing to next track after failure')
          void playNextRef.current?.(true)
        } else {
          console.warn('[Player] Exceeded consecutive playback failures, stopping')
          setIsPlaying(false)
          isPlayingRef.current = false
          setPlaybackStatus('error')
          if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = 'paused'
          }
        }
      } catch (recoveryErr) {
        isRecoveringStreamRef.current = false
        console.error('[Player] Error during stream recovery execution:', recoveryErr)
      }
    }

    const onOnline = () => {
      console.log('[HeartTune Audio] Network online event fired')
      playbackDiagnostics.recordMediaEvent('network_online', audio)
      if (
        isPlayingRef.current &&
        !isExplicitlyPausedRef.current &&
        audio &&
        (audio.paused || audio.readyState < 2)
      ) {
        console.log('[HeartTune Audio] Resuming playback after network reconnection')
        void audio.play().catch(() => {
          onError()
        })
      }
    }

    const onOffline = () => {
      console.warn('[HeartTune Audio] Network offline event fired')
      playbackDiagnostics.recordMediaEvent('network_offline', audio)
    }

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)

    // Restore progress on first boot if present
    if (restoreProgressRef.current > 0 && audio.currentTime === 0 && !audio.src) {
      setProgress(restoreProgressRef.current)
    }

    audio.addEventListener('loadstart', onLoadStart)
    audio.addEventListener('play', onPlayEvent)
    audio.addEventListener('playing', onPlaying)
    audio.addEventListener('pause', onPauseEvent)
    audio.addEventListener('timeupdate', onTime)
    audio.addEventListener('loadedmetadata', onDuration)
    audio.addEventListener('durationchange', onDuration)
    audio.addEventListener('waiting', onWaiting)
    audio.addEventListener('stalled', onStalled)
    audio.addEventListener('suspend', onSuspend)
    audio.addEventListener('progress', onProgress)
    audio.addEventListener('canplay', onCanPlay)
    audio.addEventListener('canplaythrough', onCanPlay)
    audio.addEventListener('seeking', onSeeking)
    audio.addEventListener('seeked', onSeeked)
    audio.addEventListener('emptied', onEmptied)
    audio.addEventListener('abort', onAbort)
    audio.addEventListener('ended', onEnd)
    audio.addEventListener('error', onError)

    return () => {
      stopProgressLoop()
      if (stallRecoveryTimer) clearTimeout(stallRecoveryTimer)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      audio.removeEventListener('loadstart', onLoadStart)
      audio.removeEventListener('play', onPlayEvent)
      audio.removeEventListener('playing', onPlaying)
      audio.removeEventListener('pause', onPauseEvent)
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onDuration)
      audio.removeEventListener('durationchange', onDuration)
      audio.removeEventListener('waiting', onWaiting)
      audio.removeEventListener('stalled', onStalled)
      audio.removeEventListener('suspend', onSuspend)
      audio.removeEventListener('progress', onProgress)
      audio.removeEventListener('canplay', onCanPlay)
      audio.removeEventListener('canplaythrough', onCanPlay)
      audio.removeEventListener('seeking', onSeeking)
      audio.removeEventListener('seeked', onSeeked)
      audio.removeEventListener('emptied', onEmptied)
      audio.removeEventListener('abort', onAbort)
      audio.removeEventListener('ended', onEnd)
      audio.removeEventListener('error', onError)
      if (blobUrlRef.current) {
        if (!Array.from(sessionBlobUrlMap.values()).includes(blobUrlRef.current)) {
          URL.revokeObjectURL(blobUrlRef.current)
        }
        blobUrlRef.current = null
      }
      if (activeFetchAbortControllerRef.current) {
        activeFetchAbortControllerRef.current.abort()
        activeFetchAbortControllerRef.current = null
      }
    }
  }, [prefetchAutoplaySongs, setDuration, setProgress, updateMediaSession])

  // Volume synchronization
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume
  }, [volume])

  const playSong = useCallback((song: Song, newQueue?: Song[]) => {
    const rawQueue = newQueue && newQueue.length ? newQueue : [song]
    const selectedIdx = rawQueue.findIndex((s) => s.id === song.id)
    const keepIdx = selectedIdx >= 0 ? selectedIdx : 0

    // Strictly deduplicate the queue while preserving the selected song at its position
    const { queue: deduplicated, newIndex } = deduplicateSongList(rawQueue, {
      keepIndex: keepIdx,
      allowUserAddedDuplicates: true,
    })

    setQueue(deduplicated)
    queueRef.current = deduplicated
    setQueueIndex(newIndex)
    queueIndexRef.current = newIndex

    if (shuffleRef.current) {
      playedShuffleIndicesRef.current = new Set([newIndex])
      shuffleHistoryRef.current = []
      nextShuffleIndexRef.current = null
    }

    void loadAndPlay(song, false, { queue: deduplicated, index: newIndex })
  }, [loadAndPlay])

  const playSongFromSearch = useCallback(
    (song: Song, searchCandidates?: Song[]) => {
      // 1. Instantly build a safe initial queue excluding same-title/remix/keyword tracks
      const rawCandidates = (searchCandidates || []).filter(
        (c) => c && c.id !== song.id && !areSongsDuplicate(song, c) && !isSameSongOrKeyword(song, c)
      )

      // Strictly deduplicate candidates against each other
      const { queue: uniqueCandidates } = deduplicateSongList(rawCandidates, {
        allowUserAddedDuplicates: false,
      })

      // Prioritize same movie/album first, then same artist in the immediate queue
      const targetAlbum = song.album?.name?.toLowerCase()
      const primaryArtist = song.artists?.primary?.[0]
      const targetArtist = (
        typeof primaryArtist === 'string' ? primaryArtist : primaryArtist?.name || ''
      ).toLowerCase()

      uniqueCandidates.sort((a, b) => {
        const aAlbum = targetAlbum && a.album?.name?.toLowerCase() === targetAlbum ? 1 : 0
        const bAlbum = targetAlbum && b.album?.name?.toLowerCase() === targetAlbum ? 1 : 0
        if (aAlbum !== bAlbum) return bAlbum - aAlbum

        const aArtist =
          targetArtist &&
          a.artists?.primary?.some(
            (art) => (typeof art === 'string' ? art : art?.name || '').toLowerCase() === targetArtist
          )
            ? 1
            : 0
        const bArtist =
          targetArtist &&
          b.artists?.primary?.some(
            (art) => (typeof art === 'string' ? art : art?.name || '').toLowerCase() === targetArtist
          )
            ? 1
            : 0
        return bArtist - aArtist
      })

      // Start playing selected song immediately with zero latency
      const initialQueue = [song, ...uniqueCandidates]
      playSong(song, initialQueue)

      // 2. Concurrently fetch full movie album and primary artist songs in the background
      void (async () => {
        try {
          const richQueue = await buildContextualQueueForSearchSong(song, searchCandidates)
          if (richQueue.length > 1 && currentSongRef.current?.id === song.id) {
            // Preserve any user-added songs if the user queued something during background fetch
            const currentQ = queueRef.current
            const userAddedSongs = currentQ.filter((s) => s._userAdded)

            let finalQueue = richQueue
            if (userAddedSongs.length > 0) {
              finalQueue = [...richQueue, ...userAddedSongs]
            }

            setQueue(finalQueue)
            queueRef.current = finalQueue
            setQueueIndex(0)
            queueIndexRef.current = 0
            void preloadUpcomingTracksRef.current?.()
          }
        } catch (err) {
          console.warn('Unable to build contextual search queue:', err)
        }
      })()
    },
    [playSong]
  )

  const addToQueue = useCallback((song: Song) => {
    const activeSong = currentSongRef.current
    const activeQueue = queueRef.current
    const activeIndex = queueIndexRef.current

    const markedSong: Song = {
      ...song,
      _userAdded: true,
      _queueUid: `${song.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    }

    if (!activeSong) {
      setQueue([markedSong])
      queueRef.current = [markedSong]
      setQueueIndex(0)
      queueIndexRef.current = 0
      void loadAndPlay(markedSong)
      return true
    }

    const baseQueue = activeQueue.length ? activeQueue : [activeSong]

    // Do not re-add if it is already playing right now
    if (baseQueue[activeIndex] && areSongsDuplicate(baseQueue[activeIndex], song)) {
      return false
    }

    // Do not duplicate if it is already the immediate next song in the queue
    if (baseQueue[activeIndex + 1] && areSongsDuplicate(baseQueue[activeIndex + 1], song)) {
      return false
    }

    // If the song is already present further down in the upcoming queue,
    // remove the later occurrence so we can move it to the top ("at the up")
    let cleanedQueue = baseQueue
    const existingUpcomingIndex = baseQueue.findIndex(
      (queuedSong, idx) => idx > activeIndex + 1 && areSongsDuplicate(queuedSong, song)
    )
    if (existingUpcomingIndex !== -1) {
      cleanedQueue = baseQueue.filter((_, idx) => idx !== existingUpcomingIndex)
    }

    const insertIndex = Math.min(Math.max(activeIndex + 1, 0), cleanedQueue.length)
    const nextQueue = [...cleanedQueue]
    nextQueue.splice(insertIndex, 0, markedSong)

    setQueue(nextQueue)
    queueRef.current = nextQueue
    
    // Proactively preload upcoming tracks when a song is added
    setTimeout(() => {
      void preloadUpcomingTracksRef.current?.()
    }, 500)

    return true
  }, [loadAndPlay])

  const playQueueAt = useCallback((index: number) => {
    const activeQueue = queueRef.current
    if (index < 0 || index >= activeQueue.length) return
    const targetSong = activeQueue[index]
    if (!targetSong) return

    setQueueIndex(index)
    queueIndexRef.current = index

    void loadAndPlay(targetSong, false, { queue: activeQueue, index })
  }, [loadAndPlay])

  const removeFromQueue = useCallback((index: number) => {
    const activeQueue = queueRef.current
    const activeIndex = queueIndexRef.current

    if (index < 0 || index >= activeQueue.length || activeQueue.length <= 1) return

    const nextQueue = activeQueue.filter((_, songIndex) => songIndex !== index)
    setQueue(nextQueue)
    queueRef.current = nextQueue

    if (index < activeIndex) {
      const newIdx = activeIndex - 1
      setQueueIndex(newIdx)
      queueIndexRef.current = newIdx
      saveQueueStateSafely(userRef.current?.id, {
        currentSong: currentSongRef.current,
        queue: nextQueue,
        queueIndex: newIdx,
        progress: progressRef.current,
        shuffle: shuffleRef.current,
        repeat: repeatRef.current,
      })
      return
    }

    if (index === activeIndex) {
      const replacementIndex = Math.min(activeIndex, nextQueue.length - 1)
      setQueueIndex(replacementIndex)
      queueIndexRef.current = replacementIndex
      saveQueueStateSafely(userRef.current?.id, {
        currentSong: nextQueue[replacementIndex] || null,
        queue: nextQueue,
        queueIndex: replacementIndex,
        progress: 0,
        shuffle: shuffleRef.current,
        repeat: repeatRef.current,
      })
      void loadAndPlay(nextQueue[replacementIndex])
    } else {
      saveQueueStateSafely(userRef.current?.id, {
        currentSong: currentSongRef.current,
        queue: nextQueue,
        queueIndex: activeIndex,
        progress: progressRef.current,
        shuffle: shuffleRef.current,
        repeat: repeatRef.current,
      })
    }
  }, [loadAndPlay])

  const setVolume = useCallback((v: number) => {
    setVolumeState(v)
    if (audioRef.current) {
      audioRef.current.volume = v
      audioRef.current.muted = v === 0
    }
  }, [])

  const toggleShuffle = useCallback(() => {
    nextShuffleIndexRef.current = null
    setShuffle((s: boolean) => {
      const nextVal = !s
      shuffleRef.current = nextVal
      if (nextVal) {
        playedShuffleIndicesRef.current = new Set(
          queueIndexRef.current >= 0 ? [queueIndexRef.current] : []
        )
        shuffleHistoryRef.current = []
      } else {
        playedShuffleIndicesRef.current.clear()
        shuffleHistoryRef.current = []
      }
      return nextVal
    })
  }, [])
  const toggleRepeat = useCallback(() => setRepeat((r: 'off' | 'all' | 'one') => {
    const nextVal = r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'
    repeatRef.current = nextVal
    if (audioRef.current) {
      audioRef.current.loop = nextVal === 'one'
    }
    return nextVal
  }), [])

  const moveInQueue = useCallback((fromIndex: number, toIndex: number) => {
    const currentQ = queueRef.current
    const currentIdx = queueIndexRef.current
    if (fromIndex < 0 || fromIndex >= currentQ.length || toIndex < 0 || toIndex >= currentQ.length) return

    const nextQueue = [...currentQ]
    const [movedItem] = nextQueue.splice(fromIndex, 1)
    nextQueue.splice(toIndex, 0, movedItem)
    queueRef.current = nextQueue
    setQueue(nextQueue)

    let nextIndex = currentIdx
    if (fromIndex === currentIdx) {
      nextIndex = toIndex
    } else if (fromIndex < currentIdx && toIndex >= currentIdx) {
      nextIndex = currentIdx - 1
    } else if (fromIndex > currentIdx && toIndex <= currentIdx) {
      nextIndex = currentIdx + 1
    }

    queueIndexRef.current = nextIndex
    setQueueIndex(nextIndex)

    saveQueueStateSafely(userRef.current?.id, {
      currentSong: currentSongRef.current,
      queue: nextQueue,
      queueIndex: nextIndex,
      progress: progressRef.current,
      shuffle: shuffleRef.current,
      repeat: repeatRef.current,
    })
  }, [])

  const playSongNext = useCallback((song: Song) => {
    const currentQ = queueRef.current
    const currentIdx = queueIndexRef.current
    const markedSong: Song = {
      ...song,
      _userAdded: true,
      _queueUid: `${song.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    }

    if (currentQ.length === 0) {
      setQueue([markedSong])
      queueRef.current = [markedSong]
      setQueueIndex(0)
      queueIndexRef.current = 0
      void loadAndPlay(markedSong)
      return
    }

    const nextQueue = [...currentQ]
    nextQueue.splice(currentIdx + 1, 0, markedSong)
    queueRef.current = nextQueue
    setQueue(nextQueue)

    saveQueueStateSafely(userRef.current?.id, {
      currentSong: currentSongRef.current,
      queue: nextQueue,
      queueIndex: currentIdx,
      progress: progressRef.current,
      shuffle: shuffleRef.current,
      repeat: repeatRef.current,
    })

    // Proactively preload this newly scheduled track
    setTimeout(() => {
      void preloadUpcomingTracksRef.current?.()
    }, 500)
  }, [loadAndPlay])

  const playSongLater = useCallback((song: Song) => {
    const currentQ = queueRef.current
    const markedSong: Song = {
      ...song,
      _userAdded: true,
      _queueUid: `${song.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    }

    if (currentQ.length === 0) {
      setQueue([markedSong])
      queueRef.current = [markedSong]
      setQueueIndex(0)
      queueIndexRef.current = 0
      void loadAndPlay(markedSong)
      return
    }

    const nextQueue = [...currentQ, markedSong]
    queueRef.current = nextQueue
    setQueue(nextQueue)

    saveQueueStateSafely(userRef.current?.id, {
      currentSong: currentSongRef.current,
      queue: nextQueue,
      queueIndex: queueIndexRef.current,
      progress: progressRef.current,
      shuffle: shuffleRef.current,
      repeat: repeatRef.current,
    })
  }, [loadAndPlay])

  const clearQueue = useCallback(() => {
    const currentQ = queueRef.current
    const currentIdx = queueIndexRef.current
    if (currentQ.length === 0) return
    const activeSong = currentQ[currentIdx] || currentSongRef.current
    const nextQueue = activeSong ? [activeSong] : []
    queueRef.current = nextQueue
    setQueue(nextQueue)
    queueIndexRef.current = 0
    setQueueIndex(0)

    saveQueueStateSafely(userRef.current?.id, {
      currentSong: activeSong || null,
      queue: nextQueue,
      queueIndex: 0,
      progress: progressRef.current,
      shuffle: shuffleRef.current,
      repeat: repeatRef.current,
    })
  }, [])

  const reorderQueue = useCallback((newQueue: Song[]) => {
    // CRITICAL: Reordering must NEVER change active playback, never call play(), and never interrupt the currently playing song
    setQueue(newQueue)
    queueRef.current = newQueue
    const currentSong = currentSongRef.current
    let nextIndex = queueIndexRef.current
    if (currentSong?.id) {
      const currentUid = currentSong._queueUid
      let foundIndex = currentUid ? newQueue.findIndex((s) => s._queueUid === currentUid) : -1
      if (foundIndex === -1) {
        foundIndex = newQueue.findIndex((s) => s.id === currentSong.id)
      }
      if (foundIndex !== -1) {
        nextIndex = foundIndex
        setQueueIndex(foundIndex)
        queueIndexRef.current = foundIndex
      }
    }
    nextShuffleIndexRef.current = null
    saveQueueStateSafely(userRef.current?.id, {
      currentSong,
      queue: newQueue,
      queueIndex: nextIndex,
      progress: progressRef.current,
      shuffle: shuffleRef.current,
      repeat: repeatRef.current,
    })
  }, [])

  const memoizedValue = useMemo(() => ({
    currentSong,
    queue,
    queueIndex,
    isPlaying,
    playbackStatus,
    loadingSongId,
    volume,
    shuffle,
    repeat,
    playSong,
    playSongFromSearch,
    addToQueue,
    playQueueAt,
    removeFromQueue,
    togglePlay,
    playNext: () => playNextRef.current?.(false),
    playPrev,
    seek,
    setVolume,
    toggleShuffle,
    toggleRepeat,
    moveInQueue,
    playSongNext,
    playSongLater,
    clearQueue,
    reorderQueue,
    isPlayerExpanded,
    setIsPlayerExpanded,
  }), [
    currentSong, queue, queueIndex, isPlaying, playbackStatus, loadingSongId, volume, shuffle, repeat, isPlayerExpanded,
    playSong, playSongFromSearch, addToQueue, playQueueAt, removeFromQueue, togglePlay, playPrev, seek, setVolume,
    toggleShuffle, toggleRepeat, moveInQueue, playSongNext, playSongLater, clearQueue, reorderQueue
  ])

  return (
    <PlayerContext.Provider value={memoizedValue}>
      {children}
      {/* 
        Mount the audio element permanently in the DOM with playsInline and preload="auto".
        This is absolutely critical for mobile lock-screen background playback and Media Session API.
      */}
      <audio ref={audioRef} preload="auto" playsInline />
    </PlayerContext.Provider>
  )
}

export function usePlayer() {
  const ctx = useContext(PlayerContext)
  if (!ctx) throw new Error('usePlayer must be used within PlayerProvider')
  return ctx
}

export function usePlayerProgress() {
  const [state, setState] = useState(() => playerProgressStore.getState())

  useEffect(() => {
    return playerProgressStore.subscribe((next) => {
      setState({ ...next })
    })
  }, [])

  return state
}
