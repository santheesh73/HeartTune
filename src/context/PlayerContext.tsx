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
import { offlineRepository, updatePlaybackPosition } from '../utils/downloads'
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
import { showToast } from '../utils/toast'

export type { PlaybackStatus }

const VOLUME_KEY = 'hearttune_volume'
const DEFAULT_VOLUME = 0.8

/** The volume belongs to the device, not to a user. */
function readSavedVolume() {
  const saved = localStorage.getItem(VOLUME_KEY)
  const volume = Number(saved)
  return saved && volume >= 0 && volume <= 1 ? volume : DEFAULT_VOLUME
}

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
      if (failedUrls?.has(localBlobUrl)) throw new Error('The saved file does not play')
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

  // The song has no stream URL, or they all failed: look it up in the catalogue.
  try {
    const playable = await prefetchManager.resolveTrack({ ...song, downloadUrl: [] })
    const url = failedUrls?.has(playable.url) ? getBestAudioUrl(playable.song, failedUrls) : playable.url
    if (url && !url.includes('preview.saavncdn.com')) {
      cache.set(song.id, {
        url,
        song: playable.song,
        expiresAt: playable.expiresAt || Date.now() + CACHE_EXPIRY,
        isLocal: false,
      })
      return { url, resolvedSong: playable.song, isLocal: false }
    }
  } catch (err) {
    console.warn('[Player] remote resolution failed for', song.name || song.id, err)
  }

  return null
}

const MAX_CONSECUTIVE_FAILURES = 4

/** Why the player moves on: a Next button, the end of the track, or a track that doesn't play. */
type AdvanceReason = 'user' | 'ended' | 'failed'

interface PlayTrackOptions {
  startAt?: number
  /**
   * chosen: the listener asked for this track.
   * next: it is the next one in the queue.
   * continue: it was playing and its stream broke.
   */
  mode?: 'chosen' | 'next' | 'continue'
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

  const [volume, setVolumeState] = useState(readSavedVolume)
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

  const queueRef = useRef(queue)
  const queueIndexRef = useRef(queueIndex)
  const shuffleRef = useRef(shuffle)
  const repeatRef = useRef(repeat)
  const languageRef = useRef(language)
  const currentSongRef = useRef<Song | null>(currentSong)
  const isPlayingRef = useRef(isPlaying)
  const isExplicitlyPausedRef = useRef(false)
  const userRef = useRef(user)
  // See playTrack. 'resolving': looking for a stream while the last song may still play.
  // 'starting': the audio element has the stream but no sound yet.
  const loadPhaseRef = useRef<'resolving' | 'starting' | null>(null)
  const playRequestIdRef = useRef(0)
  const streamFailedRef = useRef<(() => void) | null>(null)
  // The audio element holds a stream that doesn't play.
  const isStreamDeadRef = useRef(false)
  const unrecordedSongRef = useRef<Song | null>(null)
  const autoAdvancedAtRef = useRef(-Infinity)
  
  // Refs for media session callbacks and hoisted handlers
  const togglePlayRef = useRef<() => void>(() => {})
  const playNextRef = useRef<(reason: AdvanceReason) => Promise<void>>(async () => {})
  const playPrevRef = useRef<() => void>(() => {})
  const seekRef = useRef<(t: number) => void>(() => {})
  const preloadUpcomingTracksRef = useRef<() => Promise<void>>(async () => {})
  const playTrackRef = useRef<(song: Song, options?: PlayTrackOptions) => Promise<void>>(async () => {})

  const autoplayPromiseRef = useRef<Promise<Song[]> | null>(null)
  const failedTrackIdsRef = useRef<Set<string>>(new Set())
  // Streams of the requested song that didn't work.
  const failedUrlsRef = useRef<Set<string>>(new Set())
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
      playRequestIdRef.current += 1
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

  const setLoading = useCallback((songId: string | null, phase: typeof loadPhaseRef.current) => {
    setLoadingSongId(songId)
    loadPhaseRef.current = phase
  }, [])

  const unmute = useCallback((audio: HTMLAudioElement) => {
    audio.muted = false
    if (audio.volume === 0 && volumeRef.current > 0) {
      audio.volume = volumeRef.current
    }
  }, [])

  const showStopped = useCallback((status: PlaybackStatus) => {
    setIsPlaying(false)
    isPlayingRef.current = false
    setPlaybackStatus(status)
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
  }, [])

  const discardStream = useCallback((songId: string, url: string) => {
    failedUrlsRef.current.add(url)
    streamCacheRef.current.delete(songId)
    prefetchManager.invalidateCache(songId)
  }, [])

  /** Runs when sound comes out. A song counts as played from here, not from the click. */
  const onTrackStarted = useCallback(() => {
    setLoading(null, null)
    consecutiveFailuresRef.current = 0
    failedTrackIdsRef.current.clear()

    const song = unrecordedSongRef.current
    if (!song) return
    unrecordedSongRef.current = null
    performanceTracker.record('PLAYBACK_START', { trackId: song.id })

    const currentUser = userRef.current
    void addRecentlyPlayed(currentUser?.id || getEffectiveUserId(), song).catch((error) => {
      if (!isOfflineError(error)) {
        console.warn('Unable to store recently played song:', error)
      }
    })
    if (currentUser) {
      recordInteraction({ userId: currentUser.id, trackId: song.id, eventType: 'play', song })
    }
  }, [setLoading])

  /** Too many tracks in a row don't play, or there is none left to try. */
  const giveUp = useCallback(() => {
    setLoading(null, null)
    const audio = audioRef.current
    const current = currentSongRef.current
    const index = queueRef.current.findIndex((song) => song.id === current?.id)
    if (index !== -1 && queueRef.current[queueIndexRef.current]?.id !== current?.id) {
      setQueueIndex(index)
      queueIndexRef.current = index
    }

    if (audio && !audio.paused && !isStreamDeadRef.current) {
      // The last song never stopped.
      setPlaybackStatus('playing')
    } else {
      audio?.pause()
      showStopped('error')
    }
    showToast("Couldn't play this song. Check your connection and try again.", 'error')
  }, [setLoading, showStopped])

  /**
   * The only way a track gets into the audio element. Callers set the queue position first.
   *
   * Each call replaces the one before it: only the newest may change what is shown or heard. It
   * tries the track's streams in order, and moves on to the next track only when all have failed.
   * Until the first stream is found, the last song keeps playing.
   */
  const playTrack = useCallback(
    async (song: Song, { startAt = 0, mode = 'chosen' }: PlayTrackOptions = {}): Promise<void> => {
      const audio = audioRef.current
      if (!audio) return

      const requestId = ++playRequestIdRef.current
      const isNewest = () => playRequestIdRef.current === requestId

      streamFailedRef.current = null
      isExplicitlyPausedRef.current = false
      if (mode !== 'continue') failedUrlsRef.current = new Set()
      if (mode === 'chosen') {
        consecutiveFailuresRef.current = 0
        failedTrackIdsRef.current.clear()
      }
      setLoading(song.id, 'resolving')
      setPlaybackStatus('resolving')
      playbackDiagnostics.startSession(song.id, requestId, { songName: song.name, mode })
      performanceTracker.record('AUDIO_SOURCE_REQUEST', { trackId: song.id })
      // Phones end a media session that isn't playing, so say so before the stream is found.
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'

      for (let attempt = 1; ; attempt += 1) {
        const source = await resolvePlayableSource(song, streamCacheRef.current, failedUrlsRef.current)
        if (!isNewest()) return
        if (!source) break

        const { url, resolvedSong } = source
        if (attempt > 1) playbackDiagnostics.recordRecoveryAttempt(attempt, 'next_stream', { startAt })
        if (mode !== 'continue') unrecordedSongRef.current = resolvedSong
        setCurrentSong(resolvedSong)
        currentSongRef.current = resolvedSong
        setDuration(resolvedSong.duration || 0)
        setProgress(startAt)
        updateMediaSession(resolvedSong)

        if (audio.src !== url || isStreamDeadRef.current) audio.src = url
        isStreamDeadRef.current = false
        audio.loop = repeatRef.current === 'one'
        audio.currentTime = startAt
        performanceTracker.record('AUDIO_SOURCE_READY', { trackId: resolvedSong.id })

        if (isExplicitlyPausedRef.current) {
          // Paused while the stream was being looked up: have the song ready, but silent.
          setLoading(null, null)
          showStopped('paused')
          return
        }

        setLoading(song.id, 'starting')
        setPlaybackStatus('loading')
        unmute(audio)
        const outcome = await new Promise<'playing' | 'stopped' | 'failed'>((resolve) => {
          streamFailedRef.current = () => resolve('failed')
          audio.play().then(
            () => resolve('playing'),
            // Paused before it started, or the browser wants a tap first. The stream is fine.
            (error: Error) => resolve(['AbortError', 'NotAllowedError'].includes(error.name) ? 'stopped' : 'failed')
          )
        })
        if (!isNewest()) return
        streamFailedRef.current = null

        if (outcome !== 'failed') {
          setLoading(null, null)
          if (audio.paused) showStopped('paused')
          return
        }
        console.warn(`[Player] Stream ${attempt} of "${song.name}" failed:`, playbackDiagnostics.sanitizeUrl(url))
        isStreamDeadRef.current = true
        discardStream(song.id, url)
        setLoading(song.id, 'resolving')
      }

      console.warn('[Player] No stream of this track plays:', song.name)
      failedTrackIdsRef.current.add(song.id)
      consecutiveFailuresRef.current += 1
      const lastSongStillPlays = !audio.paused && !isStreamDeadRef.current
      if (consecutiveFailuresRef.current >= MAX_CONSECUTIVE_FAILURES || (mode === 'chosen' && lastSongStillPlays)) {
        giveUp()
      } else {
        await playNextRef.current('failed')
      }
    },
    [discardStream, giveUp, setDuration, setLoading, setProgress, showStopped, unmute, updateMediaSession]
  )

  /** The queue has nothing after this track. */
  const stayHere = useCallback((reason: AdvanceReason) => {
    if (reason === 'failed') {
      giveUp()
    } else if (audioRef.current?.paused || audioRef.current?.ended) {
      showStopped('ended')
    }
  }, [giveUp, showStopped])

  const playSmartAutoplay = useCallback(async (reason: AdvanceReason): Promise<void> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      stayHere(reason)
      return
    }

    const requestId = playRequestIdRef.current
    const recommendations = await prefetchAutoplaySongs()
    // The listener picked something else meanwhile.
    if (playRequestIdRef.current !== requestId) return

    const nextIdx = queueIndexRef.current + 1
    if (nextIdx >= queueRef.current.length && recommendations.length > 0) {
      const extended = deduplicateSongList([...queueRef.current, ...recommendations]).queue
      setQueue(extended)
      queueRef.current = extended
    }

    const next = queueRef.current[nextIdx]
    if (!next) {
      stayHere(reason)
      return
    }
    setQueueIndex(nextIdx)
    queueIndexRef.current = nextIdx
    await playTrack(next, { mode: 'next' })
  }, [playTrack, prefetchAutoplaySongs, stayHere])

  /** The queue position after this one, leaving out tracks that just failed. */
  const pickNextIndex = useCallback((): number | 'autoplay' | 'end' => {
    const q = queueRef.current
    const idx = queueIndexRef.current
    const rep = repeatRef.current
    const canPlay = (index: number) => index !== idx && !failedTrackIdsRef.current.has(q[index]?.id)
    const keepsGoing = smartMixEngine.getIsEnabled() || rep === 'one'

    if (shuffleRef.current) {
      const planned = nextShuffleIndexRef.current
      nextShuffleIndexRef.current = null
      if (planned !== null && planned < q.length && canPlay(planned)) return planned

      const playable = q.map((_, index) => index).filter(canPlay)
      let unplayed = playable.filter((index) => !playedShuffleIndicesRef.current.has(index))
      if (!unplayed.length && rep === 'all') {
        playedShuffleIndicesRef.current = new Set([idx])
        unplayed = playable
      }
      if (unplayed.length) return unplayed[Math.floor(Math.random() * unplayed.length)]
    } else {
      for (let index = idx + 1; index < q.length; index += 1) {
        if (canPlay(index)) return index
      }
      if (rep === 'all') {
        for (let index = 0; index < idx; index += 1) {
          if (canPlay(index)) return index
        }
      }
    }
    return keepsGoing && rep !== 'all' ? 'autoplay' : 'end'
  }, [])

  const playNextTrack = useCallback(async (reason: AdvanceReason): Promise<void> => {
    const audio = audioRef.current
    const currentTrack = currentSongRef.current

    if (reason === 'ended') autoAdvancedAtRef.current = performance.now()
    if (reason === 'user') {
      // The track ended just before the click, so the player has already moved on. Nobody can
      // have heard the new track and rejected it this fast.
      if (performance.now() - autoAdvancedAtRef.current < 400) {
        autoAdvancedAtRef.current = -Infinity
        return
      }
      consecutiveFailuresRef.current = 0

      // Clicking past tracks that never started says nothing about them.
      if (currentTrack && !loadPhaseRef.current) {
        if (userRef.current && progressRef.current < (currentTrack.duration || 1) * 0.8) {
          recordInteraction({
            userId: userRef.current.id,
            trackId: currentTrack.id,
            eventType: 'skip',
            song: currentTrack,
          })
        }
        if (progressRef.current < 30) smartMixEngine.recordTrackSkip(currentTrack.id)
      }
    }

    if (queueRef.current.length === 1 && repeatRef.current !== 'off' && reason !== 'failed' && currentTrack) {
      if (audio && audio.src && !isStreamDeadRef.current) {
        audio.currentTime = 0
        setProgress(0)
        audio.play().catch((error) => console.warn('[Player] Unable to repeat the track:', error))
      } else {
        await playTrack(currentTrack, { mode: 'next' })
      }
      return
    }

    const next = queueRef.current.length > 1 ? pickNextIndex() : reason === 'failed' && repeatRef.current !== 'off' ? 'end' : 'autoplay'
    if (next === 'autoplay') {
      await playSmartAutoplay(reason)
      return
    }
    if (next === 'end') {
      stayHere(reason)
      return
    }

    if (shuffleRef.current) {
      if (reason !== 'failed') shuffleHistoryRef.current.push(queueIndexRef.current)
      playedShuffleIndicesRef.current.add(next)
    }
    setQueueIndex(next)
    queueIndexRef.current = next
    await playTrack(queueRef.current[next], { mode: 'next' })
  }, [pickNextIndex, playSmartAutoplay, playTrack, setProgress, stayHere])

  // Callbacks
  const togglePlay = useCallback(() => {
    const audio = audioRef.current
    const song = currentSongRef.current
    if (!audio || !song) return

    if (!audio.paused) {
      isExplicitlyPausedRef.current = true
      audio.pause()
      return
    }

    isExplicitlyPausedRef.current = false
    // The requested song starts as soon as its stream is found.
    if (loadPhaseRef.current === 'resolving') return

    if (!audio.src || isStreamDeadRef.current) {
      void playTrack(song, { startAt: progressRef.current })
    } else {
      unmute(audio)
      audio.play().catch((error) => console.warn('[Player] play() refused:', error))
    }
  }, [playTrack, unmute])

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

    void playTrack(targetSong)
  }, [playTrack])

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
    playNextRef.current = playNextTrack
    preloadUpcomingTracksRef.current = preloadUpcomingTracks
    playTrackRef.current = playTrack
  }, [togglePlay, playPrev, seek, playNextTrack, preloadUpcomingTracks, playTrack])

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

      // The audio element's play and pause events update the state on screen and here.
      setHandler('play', () => {
        if (audioRef.current?.paused) togglePlayRef.current()
      })
      const pause = () => {
        if (audioRef.current && !audioRef.current.paused) togglePlayRef.current()
      }
      setHandler('pause', pause)
      setHandler('stop', pause)
      setHandler('previoustrack', () => playPrevRef.current())
      setHandler('nexttrack', () => { void playNextRef.current('user') })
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
    audio.volume = volumeRef.current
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
      // The browser also pauses at the end of a track and when a stream fails. onEnd and onError
      // take it from there.
      if (audio.ended || audio.error) return

      // Any other pause is meant: the button, unplugged headphones, a call, another app.
      isExplicitlyPausedRef.current = true
      stopProgressLoop()
      setIsPlaying(false)
      isPlayingRef.current = false
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused'
      }
      updateMediaPositionState()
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
    }

    const onPlaying = () => {
      isBufferingRef.current = false
      consecutiveStalls = 0
      if (stallRecoveryTimer) {
        clearTimeout(stallRecoveryTimer)
        stallRecoveryTimer = null
      }
      // While another song is being looked up, this is still the last one.
      if (loadPhaseRef.current !== 'resolving') onTrackStarted()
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
      // A click is already on its way to another track. Don't move twice.
      if (loadPhaseRef.current) return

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
        void playNextRef.current('ended')
      }
    }

    const onError = () => {
      const song = currentSongRef.current
      const mediaErr = audio.error
      playbackDiagnostics.recordError('audio_element_error', mediaErr ? `${mediaErr.code}: ${mediaErr.message}` : 'Audio element error', mediaErr)
      console.warn('[Player] Stream failed for:', song?.name, playbackDiagnostics.sanitizeUrl(audio.src), 'Error code:', mediaErr?.code)

      isStreamDeadRef.current = true
      if (streamFailedRef.current) {
        // playTrack is waiting for this stream and tries the next one.
        streamFailedRef.current()
      } else if (song && isPlayingRef.current && !loadPhaseRef.current) {
        // It broke while playing: go on from here with another stream.
        discardStream(song.id, audio.src)
        void playTrackRef.current(song, { startAt: audio.currentTime || progressRef.current, mode: 'continue' })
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
    }
  }, [discardStream, onTrackStarted, prefetchAutoplaySongs, setDuration, setProgress, updateMediaSession])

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

    void playTrack(song)
  }, [playTrack])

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
      void playTrack(markedSong)
      return true
    }

    const baseQueue = activeQueue.length ? activeQueue : [activeSong]

    // Do not re-add if it is already playing right now
    if (baseQueue[activeIndex] && areSongsDuplicate(baseQueue[activeIndex], song)) {
      return false
    }

    // The songs the listener added earlier come first, in the order they were added.
    let insertIndex = Math.min(Math.max(activeIndex + 1, 0), baseQueue.length)
    while (baseQueue[insertIndex]?._userAdded) insertIndex += 1

    const existingIndex = baseQueue.findIndex(
      (queuedSong, index) => index > activeIndex && areSongsDuplicate(queuedSong, song)
    )
    // It already waits among them.
    if (existingIndex !== -1 && existingIndex < insertIndex) return false

    // If it comes later in the queue, move it up.
    const nextQueue = baseQueue.filter((_, index) => index !== existingIndex)
    nextQueue.splice(insertIndex, 0, markedSong)
    const isAlreadyNext = existingIndex === activeIndex + 1

    setQueue(nextQueue)
    queueRef.current = nextQueue
    
    // Proactively preload upcoming tracks when a song is added
    setTimeout(() => {
      void preloadUpcomingTracksRef.current?.()
    }, 500)

    return !isAlreadyNext
  }, [playTrack])

  const playQueueAt = useCallback((index: number) => {
    const activeQueue = queueRef.current
    if (index < 0 || index >= activeQueue.length) return
    const targetSong = activeQueue[index]
    if (!targetSong) return

    setQueueIndex(index)
    queueIndexRef.current = index

    void playTrack(targetSong)
  }, [playTrack])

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
      void playTrack(nextQueue[replacementIndex])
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
  }, [playTrack])

  const setVolume = useCallback((v: number) => {
    setVolumeState(v)
    localStorage.setItem(VOLUME_KEY, String(v))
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
      void playTrack(markedSong)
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
  }, [playTrack])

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
      void playTrack(markedSong)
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
  }, [playTrack])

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
    playNext: () => void playNextRef.current('user'),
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
