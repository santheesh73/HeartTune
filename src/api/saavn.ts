import type { Album, Playlist, Song, ArtistDetail, Artist } from '../types'
import { secureJsonFetch, getOriginBase } from '../lib/apiClient'
import { auditLog, captureAppError } from '../lib/monitoring'
import { deduplicateSongList } from '../lib/utils/queueDeduplication'
import { rankSongCandidates } from '../lib/search/canonicalSongMatcher'

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '')
}

function readEnv(name: string) {
  if (typeof process !== 'undefined' && process.env?.[name]) {
    return process.env[name]
  }

  return undefined
}

function getApiBase() {
  const configured = readEnv('NEXT_PUBLIC_SAAVN_API_URL')
  if (configured && !configured.includes('your-saavn-api-url')) {
    return `${trimTrailingSlash(configured)}/api`
  }
  return 'https://saavn.sumit.co/api'
}

const BASE = getApiBase()
const API_CACHE_TTL_MS = 15 * 60 * 1000

const apiResponseCache = new Map<string, { expiresAt: number; data: unknown }>()
const apiInFlight = new Map<string, Promise<unknown>>()

// Memory cache for full song objects to eliminate playback delay
const fullSongCache = new Map<string, Song>()

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function sanitizeApiValue<T>(value: T): T {
  if (typeof value === 'string') {
    return decodeHtmlEntities(value) as T
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeApiValue(item)) as T
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, sanitizeApiValue(item)])
    ) as T
  }

  return value
}

let lastErrorAuditLog = 0
let primaryDownUntil = 0

/** A request with a signal is the caller's own to cancel, so nobody else gets to wait for it. */
async function fetchApi<T>(path: string, signal?: AbortSignal): Promise<T> {
  const cached = apiResponseCache.get(path)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data as T
  }

  const pending = apiInFlight.get(path)
  if (pending) {
    return pending as Promise<T>
  }

  const request = (async () => {
    const isPrimaryHealthy = Date.now() > primaryDownUntil

    // 1. Primary API: attempt primary source if healthy and not known to be down
    if (isPrimaryHealthy && !BASE.includes('sumit.co')) {
      try {
        const json = await secureJsonFetch<{ success?: boolean; data?: unknown }>(`${BASE}${path}`, {
          retries: 0,
          timeoutMs: 1500,
          signal,
          validate: (value): value is { success?: boolean; data?: unknown } =>
            Boolean(value && typeof value === 'object' && 'success' in value && 'data' in value),
        })
        if (json.success && json.data) {
          const data = sanitizeApiValue(json.data) as T
          apiResponseCache.set(path, {
            data,
            expiresAt: Date.now() + API_CACHE_TTL_MS,
          })
          return data
        }
      } catch {
        signal?.throwIfAborted()
        primaryDownUntil = Date.now() + 15 * 60_000 // 15 min cooldown on failure
      }
    }

    try {
      if (typeof window === 'undefined') {
        const { executeSaavnFallback } = await import('../lib/saavnFallback')
        const fallbackRes = await executeSaavnFallback(path)
        if (fallbackRes.success && fallbackRes.data) {
          const data = sanitizeApiValue(fallbackRes.data) as T
          apiResponseCache.set(path, {
            data,
            expiresAt: Date.now() + API_CACHE_TTL_MS,
          })
          return data
        }
      } else {
        const fallbackUrl = `${getOriginBase()}/api/saavn-fallback?path=${encodeURIComponent(path)}`
        const fallbackJson = await secureJsonFetch<{ success?: boolean; data?: unknown }>(fallbackUrl, {
          retries: 0,
          signal,
          validate: (value): value is { success?: boolean; data?: unknown } =>
            Boolean(value && typeof value === 'object' && 'success' in value && 'data' in value),
        })
        if (fallbackJson.success && fallbackJson.data) {
          const data = sanitizeApiValue(fallbackJson.data) as T
          apiResponseCache.set(path, {
            data,
            expiresAt: Date.now() + API_CACHE_TTL_MS,
          })
          return data
        }
      }
    } catch {
      signal?.throwIfAborted()
      // Fallback failed
    }

    const eventType = path.startsWith('/search') ? 'search_failure' : path.startsWith('/songs') ? 'playback_failure' : 'api_failure'
    if (Date.now() - lastErrorAuditLog > 15_000) {
      lastErrorAuditLog = Date.now()
      await auditLog(eventType, { action: eventType, path }).catch(() => {})
    }
    await captureAppError(new Error(`API failed for ${path}`), { path, eventType })
    
    // Throw the error so callers can trigger their offline fallbacks.
    throw new Error(`API request failed for: ${path}`)
  })()
  if (signal) return request

  void request.catch(() => {}).finally(() => {
    apiInFlight.delete(path)
  })

  apiInFlight.set(path, request)
  return request
}

function normalizeSearchQuery(query: string) {
  return query.replace(/\s+/g, ' ').trim()
}

function buildSongSearchQueries(query: string) {
  const normalized = normalizeSearchQuery(query)
  const withoutParentheses = normalizeSearchQuery(query.replace(/\([^)]*\)/g, ' '))
  const beforeParentheses = normalizeSearchQuery(query.split('(')[0] || '')

  return Array.from(
    new Set([normalized, withoutParentheses, beforeParentheses].filter(Boolean))
  )
}

function buildRelatedSongQueries(query: string) {
  const normalized = normalizeSearchQuery(query)
  if (!normalized) return []

  const withoutSongWord = normalizeSearchQuery(
    normalized.replace(/\b(songs?|hits?|music|playlist|playlists)\b/gi, ' ')
  )
  const baseTerms = Array.from(
    new Set([normalized, withoutSongWord].filter(Boolean))
  )

  const expanded = baseTerms.flatMap((term) => [
    term,
    `${term} songs`,
    `${term} hits`,
    `${term} movie songs`,
    `${term} best songs`,
  ])

  return Array.from(new Set(expanded.map(normalizeSearchQuery).filter(Boolean)))
}

function mergeUniqueSongs(songs: Song[]) {
  const seen = new Set<string>()
  return songs.filter((song) => {
    if (seen.has(song.id)) return false
    seen.add(song.id)
    return true
  })
}

export async function searchSongs(query: string, page = 1, limit = 20, signal?: AbortSignal) {
  const queries = buildSongSearchQueries(query).slice(0, 2)
  if (!queries.length) return { results: [], total: 0 }

  // 1. If only 1 query or limit <= 20, fetch primary query directly
  if (queries.length === 1 || limit <= 20) {
    const data = await fetchApi<{ results: Song[]; total: number }>(
      `/search/songs?query=${encodeURIComponent(queries[0])}&page=${page}&limit=${limit}`,
      signal
    ).catch(() => ({ results: [] as Song[], total: 0 }))

    const songs = Array.isArray(data?.results) ? data.results : []
    // If primary query returned enough results or there is no secondary query, return immediately
    if (songs.length >= Math.min(limit, 12) || queries.length === 1) {
      const merged = mergeUniqueSongs(songs)
      return { results: merged.slice(0, limit), total: Math.max(data?.total || 0, merged.length) }
    }

    // Otherwise, fetch secondary query to supplement
    const secData = await fetchApi<{ results: Song[]; total: number }>(
      `/search/songs?query=${encodeURIComponent(queries[1])}&page=${page}&limit=${limit}`,
      signal
    ).catch(() => ({ results: [] as Song[], total: 0 }))

    const combined = mergeUniqueSongs([...songs, ...(Array.isArray(secData?.results) ? secData.results : [])])
    return { results: combined.slice(0, limit), total: Math.max(data?.total || 0, secData?.total || 0, combined.length) }
  }

  // 2. If multiple queries with higher limit (>20), fetch concurrently in parallel for 2x faster retrieval
  const [data1, data2] = await Promise.all([
    fetchApi<{ results: Song[]; total: number }>(
      `/search/songs?query=${encodeURIComponent(queries[0])}&page=${page}&limit=${limit}`
    ).catch(() => ({ results: [] as Song[], total: 0 })),
    fetchApi<{ results: Song[]; total: number }>(
      `/search/songs?query=${encodeURIComponent(queries[1])}&page=${page}&limit=${limit}`
    ).catch(() => ({ results: [] as Song[], total: 0 })),
  ])

  const results: Song[] = []
  if (Array.isArray(data1?.results)) results.push(...data1.results)
  if (Array.isArray(data2?.results)) results.push(...data2.results)

  const merged = mergeUniqueSongs(results)
  const total = Math.max(data1?.total || 0, data2?.total || 0, merged.length)
  return { results: merged.slice(0, limit), total }
}

export async function searchRelatedSongs(query: string, minimum = 20) {
  const queries = buildRelatedSongQueries(query).slice(0, 2)
  const pageSize = Math.max(minimum, 20)
  if (!queries.length) return { results: [], total: 0 }

  // Execute candidate queries concurrently in parallel
  const fetches = queries.map((term) =>
    fetchApi<{ results: Song[]; total: number }>(
      `/search/songs?query=${encodeURIComponent(term)}&page=1&limit=${pageSize}`
    ).catch(() => ({ results: [] as Song[], total: 0 }))
  )

  const responses = await Promise.all(fetches)
  const results: Song[] = []
  let total = 0

  for (const data of responses) {
    total = Math.max(total, data?.total || 0)
    if (Array.isArray(data?.results)) {
      results.push(...data.results)
    }
  }

  const merged = mergeUniqueSongs(results)
  if (merged.length >= minimum || !queries[0]) {
    return { results: merged, total: Math.max(total, merged.length) }
  }

  // Supplementary page 2 query only if still sparse
  const page2Data = await fetchApi<{ results: Song[]; total: number }>(
    `/search/songs?query=${encodeURIComponent(queries[0])}&page=2&limit=${pageSize}`
  ).catch(() => ({ results: [] as Song[], total: 0 }))

  total = Math.max(total, page2Data?.total || 0)
  if (Array.isArray(page2Data?.results)) {
    merged.push(...page2Data.results)
  }

  const finalMerged = mergeUniqueSongs(merged)
  return { results: finalMerged, total: Math.max(total, finalMerged.length) }
}

export async function getSongSuggestions(query: string, limit = 8, language = 'all', signal?: AbortSignal) {
  if (!query.trim()) return []
  const songs = await searchSongs(query.trim(), 1, Math.max(limit * 2, 16), signal).catch(() => ({ results: [], total: 0 }))
  const filtered = filterFullSongs(songs.results)
  const canonical = rankSongCandidates(filtered, query.trim(), { language })
  const topSong = canonical[0]
  const langSorted = preferLanguageSongs(canonical, language)
  const finalSuggestions = topSong && (!langSorted[0] || langSorted[0].id !== topSong.id)
    ? [topSong, ...langSorted.filter((s) => s.id !== topSong.id)]
    : langSorted
  return finalSuggestions.slice(0, limit)
}

export function isPreviewClip(song?: Song | null) {
  if (!song) return false
  const name = (song.name || '').toLowerCase()
  return name.includes('trending version') || name.includes('(trending')
}

export function filterFullSongs(songs: Song[]) {
  return (Array.isArray(songs) ? songs : []).filter((song) => Boolean(song) && !isPreviewClip(song))
}

export function preferLanguageSongs(songs: Song[], language: string) {
  if (!language || language === 'all' || !songs.length) return songs

  const targetLang = normalizeSongLanguage(language)
  const matches = songs.filter((song) => normalizeSongLanguage(song.language) === targetLang)
  const nonMatches = songs.filter((song) => normalizeSongLanguage(song.language) !== targetLang)

  if (matches.length >= 12) return matches
  if (matches.length > 0) return [...matches, ...nonMatches]
  return songs
}

export function ensureMinimumSongs(songs: Song[], fallbackSongs: Song[], minimum = 20) {
  const primarySongs = mergeUniqueSongs(songs)
  if (primarySongs.length >= minimum) return primarySongs

  const combined = mergeUniqueSongs([...primarySongs, ...fallbackSongs])
  return combined.slice(0, Math.max(minimum, primarySongs.length))
}

function normalizeSongLanguage(lang?: string) {
  return (lang || '').trim().toLowerCase()
}

export function getHomeQuery(language: string) {
  if (language === 'all') return 'top songs'
  return `top ${language} songs`
}

export interface LyricistRef {
  id: string
  name: string
}

export const LYRICISTS_BY_LANGUAGE: Record<string, LyricistRef[]> = {
  all: [
    { id: '456259', name: 'Irshad Kamil' },
    { id: '458681', name: 'Amitabh Bhattacharya' },
    { id: '455704', name: 'Gulzar' },
  ],
  hindi: [
    { id: '456259', name: 'Irshad Kamil' },
    { id: '458681', name: 'Amitabh Bhattacharya' },
    { id: '455704', name: 'Gulzar' },
  ],
  tamil: [
    { id: '457542', name: 'Vairamuthu' },
    { id: '456470', name: 'Thamarai' },
    { id: '455170', name: 'Vaali' },
    { id: '455126', name: 'Na. Muthukumar' },
    { id: '455125', name: 'Madhan Karky' },
  ],
  telugu: [{ id: '455178', name: 'Ramajogayya Sastry' }],
  malayalam: [{ id: '758680', name: 'Vinayak Sasikumar' }],
  kannada: [{ id: '485040', name: 'Kaviraj' }],
  punjabi: [
    { id: '680475', name: 'Jaani' },
    { id: '455665', name: 'Kumaar' },
  ],
  english: [{ id: '464645', name: 'Jaideep Sahni' }],
}

export function getLyricistsForLanguage(language: string) {
  return LYRICISTS_BY_LANGUAGE[language] || LYRICISTS_BY_LANGUAGE.all
}


export async function getArtist(id: string) {
  if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && !navigator.onLine) {
    try {
      // Saved songs can have no real artist ID. The page is then opened by name.
      const isThisArtist = (a: { id: string; name: string }) => a.id === id || a.name === id
      const { getAllDownloads } = await import('../utils/downloads')
      const downloads = await getAllDownloads()
      const artistSongs = downloads
        .map((entry) => entry.song)
        .filter((song) => song.artists?.primary?.some(isThisArtist))

      if (artistSongs.length > 0) {
        const firstArtist = artistSongs[0].artists.primary.find(isThisArtist)
        return {
          id: id,
          name: firstArtist?.name || 'Downloaded Artist',
          image: firstArtist?.image || artistSongs[0].image,
          topSongs: artistSongs,
          topAlbums: []
        } as unknown as ArtistDetail
      }
    } catch (err) {
      console.warn('Failed to reconstruct artist offline:', err)
    }
    return null
  }

  const data = await fetchApi<ArtistDetail>(`/artists?id=${encodeURIComponent(id)}`)
  // JioSaavn answers an ID it doesn't know with a nameless artist.
  return data?.name ? data : null
}

export async function getArtistSongs(artistId: string, page = 1, limit = 20) {
  const data = await fetchApi<{ total: number; songs: Song[] }>(
    `/artists/${artistId}/songs?page=${page}&limit=${limit}`
  )
  return data
}

export async function getArtistAlbums(artistId: string, page = 1, limit = 12) {
  const data = await fetchApi<{ total: number; albums: Album[] }>(
    `/artists/${artistId}/albums?page=${page}&limit=${limit}`
  )
  return data
}

export async function searchAlbums(query: string, page = 1, limit = 12) {
  const data = await fetchApi<{ results: Album[]; total: number }>(
    `/search/albums?query=${encodeURIComponent(query)}&page=${page}&limit=${limit}`
  )
  return data
}

function comparableTitle(value: string) {
  return normalizeSearchQuery(value)
    .toLowerCase()
    .replace(/\b(movie|motion picture|original soundtrack|soundtrack|ost|songs?)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function searchAlbumSongs(query: string, language = 'all', limit = 24) {
  const normalized = normalizeSearchQuery(query)
  if (!normalized) return []

  const title = comparableTitle(normalized)
  if (!title) return []
  const albumQuery = language === 'all' ? normalized : `${normalized} ${language}`
  const searches = await Promise.all([
    searchAlbums(normalized, 1, 12).catch(() => ({ results: [] as Album[], total: 0 })),
    ...(albumQuery === normalized ? [] : [searchAlbums(albumQuery, 1, 12).catch(() => ({ results: [] as Album[], total: 0 }))]),
  ])

  const albums = searches.flatMap((result) => (Array.isArray(result?.results) ? result.results : []))
  const uniqueAlbums = Array.from(
    new Map(albums.filter((album) => Boolean(album && album.id)).map((album) => [album.id, album])).values()
  )
  const ranked = uniqueAlbums
    .map((album) => {
      const albumTitle = comparableTitle(album.name || '')
      const exactTitle = albumTitle === title
      const titleMatch = exactTitle || albumTitle.includes(title) || title.includes(albumTitle)
      const languageMatch = language === 'all' || normalizeSongLanguage(album.language) === language
      return { album, score: (exactTitle ? 4 : titleMatch ? 2 : 0) + (languageMatch ? 1 : 0) }
    })
    .filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)

  const albumRequests = await Promise.allSettled(ranked.map(({ album }) => getAlbum(album.id)))
  const detailedAlbums = albumRequests.flatMap((result) =>
    result.status === 'fulfilled' && result.value ? [result.value] : []
  )
  return mergeUniqueSongs(
    detailedAlbums.flatMap((album) => album?.songs || [])
  ).slice(0, limit)
}

export async function searchPlaylists(query: string, page = 1, limit = 12) {
  const data = await fetchApi<{ results: Playlist[]; total: number }>(
    `/search/playlists?query=${encodeURIComponent(query)}&page=${page}&limit=${limit}`
  )
  return data
}

export async function searchArtists(query: string, page = 1, limit = 12) {
  const data = await fetchApi<{ results: Artist[]; total: number }>(
    `/search/artists?query=${encodeURIComponent(query)}&page=${page}&limit=${limit}`
  )
  return data
}

/** The ID of the artist with this name, or '' if the search finds nobody. */
export async function findArtistId(name: string) {
  const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const { results = [] } = await searchArtists(name, 1, 5)
  return (results.find((artist) => plain(artist.name) === plain(name)) || results[0])?.id || ''
}

export async function getAlbum(id: string) {
  if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && !navigator.onLine) {
    try {
      const { getAllDownloads } = await import('../utils/downloads')
      const downloads = await getAllDownloads()
      const albumSongs = downloads
        .map((entry) => entry.song)
        .filter((song) => song.album?.id === id)

      if (albumSongs.length > 0) {
        const first = albumSongs[0]
        return {
          id: id,
          name: first.album.name,
          image: first.image,
          songs: albumSongs,
          artists: { primary: first.artists?.primary || [] },
          year: first.year || ''
        } as Album
      }
    } catch (err) {
      console.warn('Failed to reconstruct album offline:', err)
    }
    return null
  }

  const data = await fetchApi<Album | Album[]>(`/albums?id=${id}`)
  const album = Array.isArray(data) ? data[0] : data
  if (album?.songs?.length) {
    for (const song of album.songs) {
      if (song.downloadUrl?.length) {
        fullSongCache.set(song.id, song)
      }
    }
  }
  return album
}

export async function getPlaylist(id: string, limit = 50) {
  const data = await fetchApi<Playlist | Playlist[]>(
    `/playlists?id=${encodeURIComponent(id)}&limit=${limit}`
  )
  const pl = Array.isArray(data) ? data[0] : data
  if (pl?.songs?.length) {
    const { queue } = deduplicateSongList(pl.songs, { allowUserAddedDuplicates: false })
    pl.songs = queue
    pl.songCount = queue.length
    for (const song of pl.songs) {
      if (song.downloadUrl?.length) {
        fullSongCache.set(song.id, song)
      }
    }
  }
  return pl
}

export async function getSong(id: string) {
  if (fullSongCache.has(id)) return fullSongCache.get(id)!
  const data = await fetchApi<Song[]>(`/songs?ids=${id}`)
  const s = data[0] || null
  if (s?.id) fullSongCache.set(s.id, s)
  return s
}

export async function getSongs(ids: string[]) {
  const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)))
  if (!uniqueIds.length) return []

  const missingIds = uniqueIds.filter((id) => !fullSongCache.has(id))
  if (missingIds.length === 0) {
    return uniqueIds.map((id) => fullSongCache.get(id)!).filter(Boolean)
  }

  try {
    const data = await fetchApi<Song[]>(`/songs?ids=${missingIds.map(encodeURIComponent).join(',')}`)
    const songs = Array.isArray(data) ? data : []
    for (const s of songs) {
      if (s?.id) fullSongCache.set(s.id, s)
    }
    return uniqueIds.map((id) => fullSongCache.get(id)).filter(Boolean) as Song[]
  } catch (err) {
    const cached = uniqueIds.map((id) => fullSongCache.get(id)).filter(Boolean) as Song[]
    if (cached.length > 0) return cached
    throw err
  }
}

export async function resolvePlayableSong(song: Song): Promise<Song> {
  const currentBest = getBestAudioUrl(song)
  if (currentBest && !currentBest.includes('preview.saavncdn.com')) {
    return song
  }
  if (fullSongCache.has(song.id)) {
    const cached = fullSongCache.get(song.id)!
    const cachedBest = getBestAudioUrl(cached)
    if (cachedBest && !cachedBest.includes('preview.saavncdn.com')) {
      return {
        ...song,
        ...cached,
        downloadUrl: cached.downloadUrl?.length ? cached.downloadUrl : song.downloadUrl,
        duration: cached.duration || song.duration,
      }
    }
  }

  try {
    const full = await getSong(song.id)
    if (!full) return song
    return {
      ...song,
      ...full,
      downloadUrl: full.downloadUrl?.length ? full.downloadUrl : song.downloadUrl,
      duration: full.duration || song.duration,
    }
  } catch {
    return song
  }
}

/** Replace short trending/preview clips with the full song when possible. */
export async function resolveFullSong(song: Song): Promise<Song> {
  if (!isPreviewClip(song)) return resolvePlayableSong(song)

  const cleanName = song.name
    .replace(/\(trending version\)/gi, '')
    .replace(/\(.*?trending.*?\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()

  try {
    const results = await searchSongs(cleanName, 1, 8)
    const candidates = filterFullSongs(results.results)
    const full =
      candidates.find(
        (s) =>
          s.id !== song.id &&
          (s.duration || 0) > (song.duration || 0) + 30
      ) || candidates.find((s) => s.id !== song.id)

    if (full) return resolvePlayableSong(full)
  } catch {
    /* fall through */
  }

  return resolvePlayableSong(song)
}

export function getBestImage(images: { quality: string; url: string }[], size = '500x500') {
  if (!images?.length) return ''
  const match = images.find((i) => i.quality === size)
  return match?.url || images[images.length - 1]?.url || ''
}

export function getPlayableAudioCandidates(song: Song, failedUrls?: Set<string>): string[] {
  const urls = (song.downloadUrl || []).filter(
    (u) =>
      u.url &&
      (!failedUrls || !failedUrls.has(u.url)) &&
      u.quality !== '12kbps' &&
      !(u.url.includes('preview.saavncdn.com') && (u.url.includes('_320') || u.url.includes('_160')))
  )
  const preferred = ['320kbps', '160kbps', '96kbps', '128kbps', '48kbps']
  const sorted: string[] = []
  for (const q of preferred) {
    const found = urls.find((u) => u.quality === q)
    if (found && !sorted.includes(found.url)) sorted.push(found.url)
  }
  for (const u of urls) {
    if (u.url && !sorted.includes(u.url)) sorted.push(u.url)
  }
  return sorted
}

export function getBestAudioUrl(song: Song, failedUrls?: Set<string>): string {
  const candidates = getPlayableAudioCandidates(song, failedUrls)
  return candidates[0] || ''
}


export function invalidateFullSongCache(id: string) {
  fullSongCache.delete(id)
}

export function isSongPlayable(song?: Song | null): boolean {
  if (!song || !song.id || !song.name) return false
  const bestUrl = getBestAudioUrl(song)
  return Boolean(bestUrl && !bestUrl.includes('preview.saavncdn.com'))
}

export async function getPlayableAudioUrl(song: Song) {
  const resolved = await resolveFullSong(song)
  const url = getBestAudioUrl(resolved)
  if (!url) throw new Error('No playable audio URL found')
  return { url, song: resolved }
}

export function getArtistNames(song?: Song | null): string {
  if (!song) return 'Unknown Artist'
  if (Array.isArray(song.artists?.primary) && song.artists.primary.length > 0) {
    const names = song.artists.primary
      .map((a) => (typeof a === 'string' ? a : a?.name || ''))
      .filter(Boolean)
      .join(', ')
    if (names) return names
  }
  const anySong = song as unknown as Record<string, unknown>
  if (typeof anySong.artists === 'string' && anySong.artists.trim()) {
    return anySong.artists.trim()
  }
  if (typeof anySong.artist === 'string' && anySong.artist.trim()) {
    return anySong.artist.trim()
  }
  if (typeof anySong.subtitle === 'string' && anySong.subtitle.trim()) {
    return anySong.subtitle.trim()
  }
  return 'Unknown Artist'
}

export function getSongDuration(song: Song | null, audioDuration = 0) {
  const apiDuration = song?.duration || 0
  if (!apiDuration) return audioDuration
  if (!audioDuration || !Number.isFinite(audioDuration)) return apiDuration
  return Math.max(apiDuration, audioDuration)
}

export { findSongByDuration } from '../lib/search/canonicalSongMatcher'

