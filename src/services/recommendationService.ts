import type { Song, DownloadMetadata, UserPlaylist } from '../types'
import { searchSongs, searchRelatedSongs, filterFullSongs } from '../api/saavn'
import { getRecentlyPlayed } from './recentlyPlayedService'
import { getLikedSongs } from './likedSongsService'
import { getRecentSearchHistory } from './searchHistoryService'
import { getDownloads } from './downloadService'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'
import { getRecommendations } from '../lib/recommendation/engine'
import { deduplicateRecommendations } from '../lib/recommendation/deduplication/duplicateFilter'
import { deduplicateCrossSections, isSongMatchingArtist, deduplicateItems } from '../lib/recommendation/deduplication/homeDeduplication'
import { deduplicateSongList } from '../lib/utils/queueDeduplication'
import { getEffectiveUserId } from '../utils/userSession'
import { getUserTasteState } from '../lib/interaction/interactionService'

export interface HomeSection {
  id: string
  title: string
  subtitle?: string
  targetArtist?: string
  artist?: string
  items: Song[]
  candidates?: Song[]
  type: 'song'
  priority?: number
}

export const SPECIFIC_ARTISTS = [
  { id: 'more_anirudh', artist: 'Anirudh Ravichander', title: 'More like Anirudh', subtitle: 'Shows top songs by Anirudh Ravichander.' },
  { id: 'more_vivek', artist: 'Vivek', title: 'More like Vivek', subtitle: 'Shows top songs by Vivek.' },
  { id: 'more_sai', artist: 'Sai Abhyankkar', title: 'More like Sai Abhyankkar', subtitle: 'Shows top songs by Sai Abhyankkar.' },
  { id: 'more_hiphop', artist: 'Hiphop Tamizha', title: 'More like Hiphop Tamizha', subtitle: 'Shows top songs by Hiphop Tamizha.' },
  { id: 'more_gv', artist: 'G.V. Prakash Kumar', title: 'More like G.V. Prakash', subtitle: 'Shows top songs by G.V. Prakash Kumar.' },
  { id: 'more_arr', artist: 'A.R. Rahman', title: 'More like A.R. Rahman', subtitle: 'Shows top songs by A.R. Rahman.' },
  { id: 'more_ilaiyaraaja', artist: 'Ilaiyaraaja', title: 'More like Ilaiyaraaja', subtitle: 'Shows top songs by Ilaiyaraaja.' },
]

export function getArtistSearchQueries(artistId: string, artistName: string, language: string): string[] {
  const langSuffix = language === 'all' ? '' : ` ${language}`
  if (artistId === 'more_sai') {
    return [
      `Sai Abhyankkar${langSuffix}`.trim(),
      `Sai Abhyankkar hits`,
      `Katchi Sera Sai Abhyankkar`,
      `Aasa Kooda Sai Abhyankkar`,
      `Radhimaa Sai Abhyankkar`,
      `Pavazha Malli Sai Abhyankkar`,
      `Sithira Puthiri Sai Abhyankkar`,
      `Boom Boom Sai Abhyankkar`,
    ]
  }
  if (artistId === 'more_vivek') {
    return [
      `Vivek-Mervin hits${langSuffix}`.trim(),
      `Vivek lyricist hits${langSuffix}`.trim(),
      `Vivek hits${langSuffix}`.trim(),
      `Orasaadha Vivek`,
      `Chumma Kizhi Vivek`,
      `Singappenney Vivek`,
    ]
  }
  return [
    `${artistName}${langSuffix}`.trim(),
    `${artistName} hits${langSuffix}`.trim(),
    `${artistName} best songs${langSuffix}`.trim(),
  ]
}

export interface HomeFeedConfig {
  id: string
  queryKey: string[]
  fetchFn: () => Promise<HomeSection | null>
}

export interface UserProfile {
  topArtists: string[]
  topLanguages: string[]
  topGenres: string[]
  recentSeedSongs: string[]
}

interface CacheEntry {
  value: unknown
  expiresAt: number
}

const redisMemoryCache = new Map<string, CacheEntry>()
const inFlightGetPromises = new Map<string, Promise<unknown>>()
let redisCooldownUntil = 0

let getCacheQueue: { key: string; resolve: (val: unknown) => void }[] = []
let getCacheTimeout: ReturnType<typeof setTimeout> | null = null

async function flushGetCacheQueue() {
  if (getCacheQueue.length === 0) return
  const queue = [...getCacheQueue]
  getCacheQueue = []

  const keys = Array.from(new Set(queue.map(q => q.key)))
  if (keys.length === 0) return

  try {
    const res = await fetch('/api/redis/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'GET', keys })
    })

    if (res.status === 429) {
      redisCooldownUntil = Date.now() + 10_000
      queue.forEach(q => q.resolve(null))
      return
    }

    const json = await res.json()
    const data = json?.data || {}
    const now = Date.now()

    keys.forEach(k => {
      const val = data[k] ?? null
      redisMemoryCache.set(k, {
        value: val,
        expiresAt: now + (val ? 300_000 : 60_000)
      })
    })

    queue.forEach(q => q.resolve(data[q.key] ?? null))
  } catch {
    queue.forEach(q => q.resolve(null))
  }
}

async function getRedisCache<T>(key: string): Promise<T | null> {
  const mem = redisMemoryCache.get(key)
  if (mem && mem.expiresAt > Date.now()) {
    return mem.value as T
  }

  if (Date.now() < redisCooldownUntil) {
    return null
  }

  const inFlight = inFlightGetPromises.get(key)
  if (inFlight) {
    return inFlight as Promise<T | null>
  }

  const promise = new Promise<T | null>((resolve) => {
    getCacheQueue.push({ key, resolve: resolve as (val: unknown) => void })
    if (!getCacheTimeout) {
      getCacheTimeout = setTimeout(() => {
        getCacheTimeout = null
        flushGetCacheQueue()
      }, 65)
    }
  })

  inFlightGetPromises.set(key, promise)
  promise.finally(() => {
    inFlightGetPromises.delete(key)
  })

  return promise
}

let setCacheQueue: { key: string; value: unknown; ttlSeconds: number }[] = []
let setCacheTimeout: ReturnType<typeof setTimeout> | null = null

async function flushSetCacheQueue() {
  if (setCacheQueue.length === 0) return
  if (Date.now() < redisCooldownUntil) {
    setCacheQueue = []
    return
  }

  const items = [...setCacheQueue]
  setCacheQueue = []

  try {
    const res = await fetch('/api/redis/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'SET', items })
    })
    if (res.status === 429) {
      redisCooldownUntil = Date.now() + 10_000
    }
  } catch {
    // Best effort
  }
}

async function setRedisCache(key: string, value: unknown, ttlSeconds = 3600) {
  redisMemoryCache.set(key, {
    value,
    expiresAt: Date.now() + ttlSeconds * 1000
  })

  const existingIdx = setCacheQueue.findIndex(item => item.key === key)
  if (existingIdx !== -1) {
    setCacheQueue[existingIdx] = { key, value, ttlSeconds }
  } else {
    setCacheQueue.push({ key, value, ttlSeconds })
  }

  if (!setCacheTimeout) {
    setCacheTimeout = setTimeout(() => {
      setCacheTimeout = null
      flushSetCacheQueue()
    }, 1500)
  }
}

const lastClearCacheTimes = new Map<string, number>()

export async function clearRecommendationsCache(userId: string) {
  if (!userId) return

  // 1. Instantly clear in-memory cache for all keys matching this user
  for (const key of Array.from(redisMemoryCache.keys())) {
    if (key.includes(userId)) {
      redisMemoryCache.delete(key)
    }
  }

  // 2. Clear any pending set operations in queue for this user
  setCacheQueue = setCacheQueue.filter(item => !item.key.includes(userId))

  // Throttle remote Redis DEL_PREFIX requests (at most once every 2 seconds per user)
  const now = Date.now()
  const lastTime = lastClearCacheTimes.get(userId) || 0
  if (now - lastTime < 2000) {
    return
  }
  lastClearCacheTimes.set(userId, now)

  try {
    // 3. Tell Upstash Redis to delete keys matching this user
    await fetch('/api/redis/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'DEL_PREFIX', prefix: userId })
    }).catch(() => {})
  } catch {
    // Best effort cache clear
  }
}

function shuffleForUser<T>(array: T[], userId: string): T[] {
  let seed = 0
  for (let i = 0; i < userId.length; i++) {
    seed = (seed * 31 + userId.charCodeAt(i)) >>> 0
  }
  const result = [...array]
  for (let i = result.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    const j = seed % (i + 1);
    const temp = result[i]
    result[i] = result[j]
    result[j] = temp
  }
  return result
}

function getArtistNames(song: Song) {
  return song?.artists?.primary?.map((a) => a.name) || []
}

function strictLanguageFilter(songs: Song[], language: string) {
  if (language === 'all') return songs
  return songs.filter(s => (s.language || '').toLowerCase() === language.toLowerCase())
}

export async function generateUserPreferenceModel(userId: string): Promise<UserProfile> {
  const cacheKey = `user_profile:${userId}`
  const cached = await getRedisCache<UserProfile>(cacheKey)
  if (cached) return cached

  const [recentSongs, likedSongs, searches, downloads] = await Promise.all([
    getRecentlyPlayed(userId, 50).catch(() => []),
    getLikedSongs(userId).catch(() => []),
    getRecentSearchHistory(userId, 20).catch(() => []),
    getDownloads(userId).catch(() => [])
  ])

  const artistWeights = new Map<string, number>()
  const languageWeights = new Map<string, number>()
  
  const LIKED_WEIGHT = 5
  const DOWNLOAD_WEIGHT = 5
  const RECENT_WEIGHT = 3

  type WeightedItem = Song | { song?: Song } | DownloadMetadata
  const addWeight = (items: WeightedItem[], weight: number) => {
    items.forEach(item => {
      if ('artist_name' in item && typeof item.artist_name === 'string') {
        const artists = item.artist_name.split(',').map(a => a.trim()).filter(Boolean)
        artists.forEach(artist => {
          artistWeights.set(artist, (artistWeights.get(artist) || 0) + weight)
        })
        return
      }
      const song = ('song' in item && item.song) ? item.song : (item as Song)
      if (!song) return
      getArtistNames(song).forEach(artist => {
        artistWeights.set(artist, (artistWeights.get(artist) || 0) + weight)
      })
      if (song.language) {
        languageWeights.set(song.language, (languageWeights.get(song.language) || 0) + weight)
      }
    })
  }

  addWeight(likedSongs, LIKED_WEIGHT)
  addWeight(downloads, DOWNLOAD_WEIGHT)
  addWeight(recentSongs, RECENT_WEIGHT)
  Object.entries(getUserTasteState(userId)?.topArtists || {}).forEach(([artist, score]) => {
    if (score > 0) artistWeights.set(artist, (artistWeights.get(artist) || 0) + score)
  })

  searches.forEach(search => {
    if (search.query) {
      const match = Array.from(artistWeights.keys()).find(a => a.toLowerCase() === search.query.toLowerCase())
      if (match) {
        artistWeights.set(match, (artistWeights.get(match) || 0) + 2)
      }
    }
  })

  const topArtists = Array.from(artistWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .map(e => e[0])
    .slice(0, 10)

  const topLanguages = Array.from(languageWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .map(e => e[0])
    .slice(0, 3)

  const profile: UserProfile = {
    topArtists,
    topLanguages: topLanguages.length > 0 ? topLanguages : [],
    topGenres: ['pop', 'romantic', 'dance'],
    recentSeedSongs: recentSongs.slice(0, 5).map(r => r.song.id)
  }

  await setRedisCache(cacheKey, profile, 43200)
  return profile
}

export async function getTrendingSongs(language: string): Promise<HomeSection | null> {
  const cacheKey = `home:trending_v3:${language}`
  const cached = await getRedisCache<HomeSection>(cacheKey)
  if (cached) return cached

  try {
    const langTerm = language === 'all' ? 'hits' : `${language} hits`
    const t1 = await searchSongs(`top ${langTerm}`, 1, 50).catch(() => ({ results: [] as Song[] }))
    let combined = [...(t1.results || [])]
    if (combined.length < 24) {
      const t2 = await searchSongs(`latest ${langTerm}`, 1, 50).catch(() => ({ results: [] as Song[] }))
      combined = [...combined, ...(t2.results || [])]
    }
    const valid = strictLanguageFilter(filterFullSongs(combined), language)
    if (valid.length > 0) {
      const section: HomeSection = {
        id: 'trending_songs',
        title: '🔥 Trending Songs',
        items: valid.slice(0, 24),
        candidates: valid,
        type: 'song',
        priority: 1
      }
      await setRedisCache(cacheKey, section, 3600)
      writeOfflineCache(cacheKey, section)
      return section
    }
  } catch {
    // Fallback to offline cache
  }
  
  const offline =
    readOfflineCache<HomeSection | null>(cacheKey, null) ||
    readOfflineCache<HomeSection | null>(cacheKey.replace('_v3', '_v2'), null) ||
    readOfflineCache<HomeSection | null>(cacheKey.replace('_v3', ''), null)
  if (offline) return offline
  return null
}

export function generateHomeFeedConfigs(userId: string | null, language: string): HomeFeedConfig[] {
  const activeUserId = getEffectiveUserId(userId)
  const configs: HomeFeedConfig[] = []

  const addRequestedSections = () => {
    configs.push({
      id: 'based_on_likes_custom',
      queryKey: ['home', 'based_on_likes', activeUserId, language],
      fetchFn: async () => {
        const cacheKey = `custom:based_on_likes_v3:${activeUserId}:${language}`
        const cached = await getRedisCache<HomeSection>(cacheKey)
        if (cached) return cached
        try {
          let query = 'blockbuster'
          let hasLikedArtists = false
          try {
            const profile = await generateUserPreferenceModel(activeUserId)
            if (profile.topArtists.length > 0) {
              query = profile.topArtists[0]
              hasLikedArtists = true
            }
          } catch {
            // Ignore profile generation failure
          }
          const queryWithLang = hasLikedArtists
            ? `${query} ${language === 'all' ? '' : language}`
            : `${language === 'all' ? '' : language} blockbuster songs`.trim()
          const [res1, res2] = await Promise.all([
            searchSongs(queryWithLang, 1, 50).catch(() => ({ results: [] })),
            searchSongs(hasLikedArtists ? `${query} best songs ${language === 'all' ? '' : language}`.trim() : `${language === 'all' ? '' : language} viral chartbuster hits`.trim(), 1, 50).catch(() => ({ results: [] })),
          ])
          const merged = [...(res1.results || []), ...(res2.results || [])]
          const valid = strictLanguageFilter(filterFullSongs(merged), language)
          if (valid.length > 0) {
            const section: HomeSection = { 
              id: 'based_on_likes_custom', 
              title: hasLikedArtists ? '❤️ Based on Your Likes' : '❤️ Made For You', 
              subtitle: hasLikedArtists
                ? "Shows top hits matching your preferences."
                : "Curated blockbuster hits to start your musical journey.",
              items: valid.slice(0, 24),
              candidates: valid,
              type: 'song',
              priority: 2
            }
            await setRedisCache(cacheKey, section, 1800)
            writeOfflineCache(cacheKey, section)
            return section
          }
        } catch {
          // Fallback to offline cache
        }
        const offline =
          readOfflineCache<HomeSection | null>(cacheKey, null) ||
          readOfflineCache<HomeSection | null>(cacheKey.replace('_v3', '_v2'), null) ||
          readOfflineCache<HomeSection | null>(cacheKey.replace('_v3', ''), null)
        if (offline) return offline
        return null
      }
    })

    const shouldIncludeTamilArtists = language === 'tamil' || language === 'all'
    const targetArtists = shouldIncludeTamilArtists ? SPECIFIC_ARTISTS : []
    targetArtists.forEach(sa => {
      configs.push({
        id: sa.id,
        queryKey: ['home', 'specific_v4', sa.id, language],
        fetchFn: async () => {
          const cacheKey = `custom:specific_v4:${sa.id}:${language}`
          const cached = await getRedisCache<HomeSection>(cacheKey)
          if (cached && (!cached.items?.length || isSongMatchingArtist(cached.items[0], sa.artist))) {
            return cached
          }
          try {
            const queries = getArtistSearchQueries(sa.id, sa.artist, language)
            const merged: Song[] = []
            for (const q of queries.slice(0, 3)) {
              const res = await searchSongs(q, 1, 50).catch(() => ({ results: [] as Song[] }))
              merged.push(...(res.results || []))
              const matchingCount = merged.filter(song => isSongMatchingArtist(song, sa.artist)).length
              if (matchingCount >= 24) break
            }
            // Strict musician attribution: only accept tracks where the musician is credited!
            const matching = merged.filter(song => isSongMatchingArtist(song, sa.artist))
            const valid = strictLanguageFilter(filterFullSongs(matching), language)
            if (valid.length > 0) {
              const section: HomeSection = { 
                id: sa.id, 
                title: sa.title, 
                subtitle: sa.subtitle,
                targetArtist: sa.artist,
                artist: sa.artist,
                items: valid.slice(0, 24),
                candidates: valid,
                type: 'song',
                priority: 10
              }
              await setRedisCache(cacheKey, section, 86400)
              writeOfflineCache(cacheKey, section)
              return section
            }
          } catch {
            // Fallback to offline cache
          }
          const offline =
            readOfflineCache<HomeSection | null>(cacheKey, null) ||
            readOfflineCache<HomeSection | null>(cacheKey.replace('_v4', '_v3'), null) ||
            readOfflineCache<HomeSection | null>(cacheKey.replace('_v4', ''), null)
          if (offline && (!offline.items?.length || isSongMatchingArtist(offline.items[0], sa.artist))) {
            return offline
          }
          return null
        }
      })
    })

    const playlists = [
      {
        id: 'playlist_hits',
        title: '🎵 Super Hit Playlist',
        subtitle: 'A curated collection of the biggest chartbusters and all-time favorites.',
        queries: (lang: string) => [
          `super hit playlist ${lang}`.trim(),
          `chartbuster hits ${lang}`.trim(),
          `blockbuster songs ${lang}`.trim(),
        ],
      },
      {
        id: 'playlist_party',
        title: '🕺 Dance Party',
        subtitle: 'High-energy dance anthems and club bangers to get the party started.',
        queries: (lang: string) => [
          `dance party playlist ${lang}`.trim(),
          `party mix hits ${lang}`.trim(),
          `club dance songs ${lang}`.trim(),
        ],
      },
      {
        id: 'romantic',
        title: '❤️ Romantic Hits',
        subtitle: 'Timeless love songs, heartfelt melodies, and soulful emotional ballads.',
        queries: (lang: string) => [
          `romantic hits ${lang}`.trim(),
          `love songs ${lang}`.trim(),
          `heart touching melody ${lang}`.trim(),
        ],
      },
      {
        id: 'party',
        title: '🎉 Party Mix',
        subtitle: 'Unstoppable celebration tracks and dancefloor favorites.',
        queries: (lang: string) => [
          `party mix ${lang}`.trim(),
          `celebration dance songs ${lang}`.trim(),
          `dj remix hits ${lang}`.trim(),
        ],
      },
      {
        id: 'chill',
        title: '🌙 Chill Vibes',
        subtitle: 'Soothing beats, relaxed melodies, and mellow moods for unwinding.',
        queries: (lang: string) => [
          `chill vibes ${lang}`.trim(),
          `relaxing acoustic ${lang}`.trim(),
          `lofi chill ${lang}`.trim(),
        ],
      },
      {
        id: 'workout',
        title: '💪 Workout Mix',
        subtitle: 'Heart-pumping rhythms and powerful tempos to fuel your training sessions.',
        queries: (lang: string) => [
          `workout mix ${lang}`.trim(),
          `energy gym motivation ${lang}`.trim(),
          `fast beat songs ${lang}`.trim(),
        ],
      },
    ]

    playlists.forEach(pl => {
      configs.push({
        id: pl.id,
        queryKey: ['home', 'playlist', pl.id, language],
        fetchFn: async () => {
          const cacheKey = `custom:playlist_v3:${pl.id}:${language}`
          const cached = await getRedisCache<HomeSection>(cacheKey)
          if (cached) return cached
          try {
            const langParam = language === 'all' ? '' : language
            const altQueries = pl.queries(langParam)

            const results = await Promise.all(
              altQueries.map(q => searchSongs(q, 1, 50).catch(() => ({ results: [] })))
            )
            const merged = results.flatMap(r => r.results || [])
            const valid = strictLanguageFilter(filterFullSongs(merged), language)
            const deduped = deduplicateItems(valid)
            if (deduped.length > 0) {
              const section: HomeSection = { 
                id: pl.id, 
                title: pl.title, 
                subtitle: pl.subtitle, 
                items: deduped.slice(0, 24),
                candidates: deduped,
                type: 'song',
                priority: 20
              }
              await setRedisCache(cacheKey, section, 86400)
              writeOfflineCache(cacheKey, section)
              return section
            }
          } catch {
            // Fallback to offline cache
          }
          const offline =
            readOfflineCache<HomeSection | null>(cacheKey, null) ||
            readOfflineCache<HomeSection | null>(cacheKey.replace('_v3', '_v2'), null) ||
            readOfflineCache<HomeSection | null>(cacheKey.replace('_v3', ''), null)
          if (offline) return offline
          return null
        }
      })
    })
  }

  const profilePromise = generateUserPreferenceModel(activeUserId)

  configs.push({
    id: 'continue_listening',
    queryKey: ['home', 'continue_listening', activeUserId],
    fetchFn: async () => {
      const recentSongs = await getRecentlyPlayed(activeUserId, 30).catch(() => [])
      const recent = Array.from(new Map(recentSongs.map(e => e.song).filter(Boolean).map(s => [s.id, s])).values()) as Song[]
      const valid = strictLanguageFilter(recent, language)
      if (valid.length > 0) {
        return {
          id: 'continue_listening',
          title: '🎧 Continue Listening',
          items: valid.slice(0, 24),
          candidates: valid,
          type: 'song',
          priority: 0
        }
      }
      return null
    }
  })

  configs.push({
    id: 'trending',
    queryKey: ['home', 'trending', language],
    fetchFn: () => getTrendingSongs(language)
  })

  addRequestedSections()

  configs.push({
    id: 'discover_weekly',
    queryKey: ['home', 'discover_weekly', activeUserId, language],
    fetchFn: async () => {
      const cacheKey = `discover_weekly:${activeUserId}:${language}`
      const cached = await getRedisCache<HomeSection>(cacheKey)
      if (cached) return cached

      try {
        // Upgraded Two-Stage Recommendation Engine Funnel
        const recResult = await getRecommendations({ userId: activeUserId, language, limit: 50 })
        const rankedSongs = strictLanguageFilter(filterFullSongs(recResult.tracks), language)
        if (rankedSongs.length > 0) {
          const section: HomeSection = {
            id: 'discover_weekly',
            title: '🎶 Discover Weekly',
            subtitle: 'Personalized multi-stage recommendations tuned to your taste.',
            items: rankedSongs.slice(0, 24),
            candidates: rankedSongs,
            type: 'song',
            priority: 25
          }
          await setRedisCache(cacheKey, section, 1800)
          return section
        }
      } catch {
        // Fallback below
      }

      try {
        const profile = await profilePromise
        if (profile.topArtists.length > 0) {
          const relatedPromises = profile.topArtists.slice(0, 2).map(artist => {
            const query = `${artist} ${language === 'all' ? '' : language}`.trim()
            return searchRelatedSongs(query, 20)
          })
          const results = await Promise.all(relatedPromises)
          const mixed = shuffleForUser(results.flatMap(r => strictLanguageFilter(filterFullSongs(r.results), language)), activeUserId)
          if (mixed.length > 0) {
            const section: HomeSection = {
              id: 'discover_weekly',
              title: '🎶 Discover Weekly',
              items: mixed.slice(0, 24),
              candidates: mixed,
              type: 'song',
              priority: 25
            }
            await setRedisCache(cacheKey, section, 1800)
            return section
          }
        } else {
          const fallbackRes = await searchSongs(`new releases ${language === 'all' ? 'hits' : language}`, 1, 40)
          const valid = strictLanguageFilter(filterFullSongs(fallbackRes.results), language)
          if (valid.length > 0) {
            const userShuffled = shuffleForUser(valid, activeUserId)
            const section: HomeSection = {
              id: 'discover_weekly',
              title: '🎶 Discover Weekly',
              subtitle: 'Fresh new releases and discoveries to kickstart your library.',
              items: userShuffled.slice(0, 24),
              candidates: userShuffled,
              type: 'song',
              priority: 25
            }
            await setRedisCache(cacheKey, section, 1800)
            return section
          }
        }
      } catch {
        // Silent catch
      }
      return null
    }
  })

  configs.push({
    id: 'trending_for_you',
    queryKey: ['home', 'trending_for_you', activeUserId, language],
    fetchFn: async () => {
      const profile = await profilePromise
      const prefLang = profile.topLanguages[0] || language
      const cacheKey = `trending_for_you:${activeUserId}:${prefLang}`
      const cached = await getRedisCache<HomeSection>(cacheKey)
      if (cached) return cached

      try {
        const trending = await searchSongs(`top ${prefLang === 'all' ? 'hits' : prefLang + ' hits'}`, 1, 50)
        const valid = strictLanguageFilter(filterFullSongs(trending.results), prefLang)
        if (valid.length > 0) {
          const section: HomeSection = {
            id: 'trending_for_you',
            title: '🔥 Trending For You',
            items: valid.slice(0, 24),
            candidates: valid,
            type: 'song',
            priority: 26
          }
          await setRedisCache(cacheKey, section, 1800)
          return section
        }
      } catch {
        // Fallback to generic trending
      }
      return getTrendingSongs(language)
    }
  })

  configs.push({
    id: 'because_you_liked',
    queryKey: ['home', 'because_you_liked', activeUserId, language],
    fetchFn: async () => {
      const profile = await profilePromise
      const hasArtist = Boolean(profile.topArtists.length)
      const topArtist = hasArtist
        ? (profile.topArtists.find((a, i) => i > 0 && a.toLowerCase() !== 'anirudh ravichander') ||
           profile.topArtists[1] ||
           profile.topArtists[0])
        : null

      const cacheKey = `because_you_liked_v3:${activeUserId}:${topArtist || 'recommended'}:${language}`
      const cached = await getRedisCache<HomeSection>(cacheKey)
      if (cached) return cached

      try {
        const query = topArtist
          ? `${topArtist} ${language === 'all' ? '' : language}`.trim()
          : `${language === 'all' ? '' : language} evergreen hits melody`.trim()
        const [related, hits, bestOf, fallbackHits] = await Promise.all([
          searchRelatedSongs(query, 50).catch(() => ({ results: [] })),
          searchSongs(topArtist ? `${topArtist} hits ${language === 'all' ? '' : language}`.trim() : `${language === 'all' ? '' : language} popular hits`, 1, 50).catch(() => ({ results: [] })),
          searchSongs(topArtist ? `${topArtist} ${language === 'all' ? '' : language}`.trim() : `${language === 'all' ? '' : language} chartbusters`, 1, 50).catch(() => ({ results: [] })),
          searchSongs(`top ${language === 'all' ? 'hits' : language + ' hits'}`, 1, 40).catch(() => ({ results: [] })),
        ])

        const combined = [
          ...(related.results || []),
          ...(hits.results || []),
          ...(bestOf.results || []),
          ...(fallbackHits.results || []),
        ]
        const valid = strictLanguageFilter(filterFullSongs(combined), language)
        if (valid.length > 0) {
          const section: HomeSection = {
            id: 'because_you_liked',
            title: topArtist ? `❤️ Because You Liked ${topArtist}` : '❤️ Recommended For You',
            subtitle: topArtist ? undefined : 'Handpicked songs you might love',
            items: valid.slice(0, 24),
            candidates: valid,
            type: 'song',
            priority: 27
          }
          await setRedisCache(cacheKey, section, 1800)
          return section
        }
      } catch {
        // Silent catch on empty recommendations
      }
      return null
    }
  })

  const mixTypes = [
    { id: 'daily_mix_1', prefix: 'Daily Mix 1', suffix: 'Mix', icon: '🎵', fallback: 'top hits songs' },
    { id: 'daily_mix_2', prefix: 'Daily Mix 2', suffix: 'Hits', icon: '🎵', fallback: 'viral chartbusters' },
    { id: 'chill_mix', prefix: 'Chill Mix', suffix: 'Chill', icon: '🌙', fallback: 'chill acoustic lofi' },
    { id: 'workout_mix', prefix: 'Workout Mix', suffix: 'Workout', icon: '💪', fallback: 'workout gym motivation energy' },
  ]

  mixTypes.forEach((mix, i) => {
    configs.push({
      id: mix.id,
      queryKey: ['home', 'mix', activeUserId, mix.id, language],
      fetchFn: async () => {
        const profile = await profilePromise
        const artist = profile.topArtists.length > 0
          ? profile.topArtists[i % profile.topArtists.length]
          : null

        const cacheKey = `mix:${activeUserId}:${mix.id}:${artist || 'default'}:${language}`
        const cached = await getRedisCache<HomeSection>(cacheKey)
        if (cached) return cached

        try {
          const query = artist
            ? `${artist} ${mix.suffix} ${language === 'all' ? '' : language}`.trim()
            : `${language === 'all' ? '' : language} ${mix.fallback}`.trim()
          const res = await searchSongs(query, 1, 50)
          const valid = strictLanguageFilter(filterFullSongs(res.results), language)
          const deduped = deduplicateItems(valid)
          if (deduped.length > 0) {
            const section: HomeSection = {
              id: mix.id,
              title: `${mix.icon} ${mix.prefix}`,
              items: deduped.slice(0, 24),
              candidates: deduped,
              type: 'song',
              priority: 30
            }
            await setRedisCache(cacheKey, section, 1800)
            return section
          }
        } catch {
          // Silent catch on empty mix
        }
        return null
      }
    })
  })

  configs.push({
    id: 'search_based',
    queryKey: ['home', 'search_based', activeUserId, language],
    fetchFn: async () => {
      const searches = await getRecentSearchHistory(activeUserId, 5).catch(() => [])
      if (searches.length > 0) {
        const topSearch = searches[0].query
        const query = `${topSearch} hits ${language === 'all' ? '' : language}`.trim()
        const searchMix = await searchSongs(query, 1, 50)
        const validSearch = strictLanguageFilter(filterFullSongs(searchMix.results), language)
        const dedupedSearch = deduplicateItems(validSearch)
        if (dedupedSearch.length > 0) {
          return {
            id: 'search_based',
            title: `Because you searched for "${topSearch}"`,
            items: dedupedSearch.slice(0, 24),
            candidates: dedupedSearch,
            type: 'song',
            priority: 40
          }
        }
      }
      return null
    }
  })

  return configs
}

export async function generateHomeFeed(userId: string | null, language: string): Promise<HomeSection[]> {
  const configs = generateHomeFeedConfigs(userId, language)
  const results = await Promise.all(configs.map(c => c.fetchFn()))
  const validSections = results.filter(Boolean) as HomeSection[]

  const allCandidates: Song[] = []
  for (const sec of validSections) {
    if (sec.candidates?.length) allCandidates.push(...sec.candidates)
    else if (sec.items?.length) allCandidates.push(...sec.items)
  }

  // Global cross-section deduplication across the entire Home feed with universal replenishment
  const crossDeduplicated = deduplicateCrossSections(validSections, {
    targetSize: 24,
    fallbackCandidates: allCandidates,
  })
  return crossDeduplicated.map((sec) => ({
    ...sec,
    items: deduplicateRecommendations(sec.items),
  }))
}

export async function getCuratedPlaylist(
  id: string,
  language = 'all'
): Promise<UserPlaylist | null> {
  const cleanId = id.replace(/^curated-/, '')
  const langSuffix = language === 'all' ? '' : ` ${language}`

  interface CuratedMeta {
    title: string
    description: string
    queries: string[]
  }

  const curatedMap: Record<string, CuratedMeta> = {
    trending: {
      title: 'Trending Now',
      description: 'The hottest trending tracks right now, curated by HeartTune.',
      queries: [`top hits${langSuffix}`, `trending songs${langSuffix}`, `latest hits${langSuffix}`],
    },
    trending_songs: {
      title: 'Trending Songs',
      description: 'The hottest trending tracks right now, curated by HeartTune.',
      queries: [`top hits${langSuffix}`, `trending songs${langSuffix}`, `latest hits${langSuffix}`],
    },
    trending_for_you: {
      title: 'Trending For You',
      description: 'Trending tracks tailored to your taste and selected language.',
      queries: [`top hits${langSuffix}`, `chartbusters${langSuffix}`],
    },
    playlist_hits: {
      title: 'Super Hit Playlist',
      description: 'A curated collection of the biggest chartbusters and all-time favorites.',
      queries: [`super hit playlist${langSuffix}`, `blockbuster songs${langSuffix}`, `chartbuster hits${langSuffix}`],
    },
    playlist_party: {
      title: 'Dance Party',
      description: 'High-energy dance anthems and club bangers to get the party started.',
      queries: [`dance party playlist${langSuffix}`, `party mix${langSuffix}`, `club dance hits${langSuffix}`],
    },
    chill: {
      title: 'Chill Vibes',
      description: 'Soothing beats, relaxed melodies, and mellow moods for unwinding.',
      queries: [`chill vibes${langSuffix}`, `relaxing acoustic${langSuffix}`, `lofi chill${langSuffix}`],
    },
    chill_mix: {
      title: 'Chill Mix',
      description: 'Mellow grooves and calming melodies crafted for quiet moments.',
      queries: [`chill vibes${langSuffix}`, `acoustic calm${langSuffix}`],
    },
    workout: {
      title: 'Workout Mix',
      description: 'Heart-pumping rhythms and powerful tempos to fuel your training sessions.',
      queries: [`workout mix${langSuffix}`, `energy gym motivation${langSuffix}`, `fast beat songs${langSuffix}`],
    },
    workout_mix: {
      title: 'Workout Mix',
      description: 'Heart-pumping rhythms and powerful tempos to fuel your training sessions.',
      queries: [`workout mix${langSuffix}`, `gym motivation beats${langSuffix}`],
    },
    romantic: {
      title: 'Romantic Hits',
      description: 'Timeless love songs, heartfelt melodies, and soulful emotional ballads.',
      queries: [`romantic hits${langSuffix}`, `love songs${langSuffix}`, `heart touching melody${langSuffix}`],
    },
    party: {
      title: 'Party Mix',
      description: 'Unstoppable celebration tracks and dancefloor favorites.',
      queries: [`party mix${langSuffix}`, `celebration dance songs${langSuffix}`, `dj remix hits${langSuffix}`],
    },
    based_on_likes_custom: {
      title: 'Based on Your Likes',
      description: 'Carefully curated hits inspired by your musical taste.',
      queries: [`top hits${langSuffix}`, `chartbuster songs${langSuffix}`],
    },
    discover_weekly: {
      title: 'Discover Weekly',
      description: 'Your weekly mixtape of fresh discoveries and personalized gems.',
      queries: [`top new music${langSuffix}`, `best indie songs${langSuffix}`, `top hits${langSuffix}`],
    },
    anirudh: {
      title: 'Rockstar Anirudh',
      description: 'High-energy viral blockbusters, mass anthems, and chartbusters by Anirudh Ravichander.',
      queries: [`Anirudh Ravichander hits`, `Anirudh Ravichander best songs`, `Anirudh movie songs`],
    },
    anirudh_hits: {
      title: 'Rockstar Anirudh',
      description: 'High-energy viral blockbusters, mass anthems, and chartbusters by Anirudh Ravichander.',
      queries: [`Anirudh Ravichander hits`, `Anirudh Ravichander best songs`, `Anirudh movie songs`],
    },
    more_anirudh: {
      title: 'More like Anirudh',
      description: 'Best compositions and chartbusters by Anirudh Ravichander.',
      queries: [`Anirudh Ravichander hits`, `Anirudh Ravichander best songs`, `Anirudh movie songs`],
    },
    arr: {
      title: 'A.R. Rahman Classics',
      description: 'Iconic masterpieces, soulful melodies, and timeless musical journeys by the Mozart of Madras.',
      queries: [`A.R. Rahman hits`, `A.R. Rahman best songs`, `A.R. Rahman classics`],
    },
    ar_rahman: {
      title: 'A.R. Rahman Classics',
      description: 'Iconic masterpieces, soulful melodies, and timeless musical journeys by the Mozart of Madras.',
      queries: [`A.R. Rahman hits`, `A.R. Rahman best songs`, `A.R. Rahman classics`],
    },
    ar_rahman_hits: {
      title: 'A.R. Rahman Classics',
      description: 'Iconic masterpieces, soulful melodies, and timeless musical journeys by the Mozart of Madras.',
      queries: [`A.R. Rahman hits`, `A.R. Rahman best songs`, `A.R. Rahman classics`],
    },
    more_arr: {
      title: 'More like A.R. Rahman',
      description: 'Iconic masterpieces and magical compositions by the Mozart of Madras.',
      queries: [`A.R. Rahman hits`, `A.R. Rahman best songs`, `A.R. Rahman classics`],
    },
    sai: {
      title: 'Sai Abhyankkar Hits',
      description: 'Viral sensations, groovy modern beats, and indie pop chartbusters by Sai Abhyankkar.',
      queries: [`Sai Abhyankkar hits`, `Katchi Sera Sai Abhyankkar`, `Aasa Kooda Sai Abhyankkar`, `Radhimaa Sai Abhyankkar`, `Pavazha Malli Sai Abhyankkar`, `Sithira Puthiri Sai Abhyankkar`],
    },
    sai_hits: {
      title: 'Sai Abhyankkar Hits',
      description: 'Viral sensations, groovy modern beats, and indie pop chartbusters by Sai Abhyankkar.',
      queries: [`Sai Abhyankkar hits`, `Katchi Sera Sai Abhyankkar`, `Aasa Kooda Sai Abhyankkar`, `Radhimaa Sai Abhyankkar`, `Pavazha Malli Sai Abhyankkar`, `Sithira Puthiri Sai Abhyankkar`],
    },
    more_sai: {
      title: 'More like Sai Abhyankkar',
      description: 'Viral hits, modern grooves, and indie sensations by Sai Abhyankkar.',
      queries: [`Sai Abhyankkar hits`, `Katchi Sera Sai Abhyankkar`, `Aasa Kooda Sai Abhyankkar`, `Radhimaa Sai Abhyankkar`, `Pavazha Malli Sai Abhyankkar`, `Sithira Puthiri Sai Abhyankkar`],
    },
    hiphop: {
      title: 'Hiphop Tamizha Anthems',
      description: 'Electrifying youth anthems, high-voltage raps, and club bangers by Hiphop Tamizha.',
      queries: [`Hiphop Tamizha hits`, `Hiphop Tamizha songs`, `Hiphop Tamizha best`],
    },
    hiphop_hits: {
      title: 'Hiphop Tamizha Anthems',
      description: 'Electrifying youth anthems, high-voltage raps, and club bangers by Hiphop Tamizha.',
      queries: [`Hiphop Tamizha hits`, `Hiphop Tamizha songs`, `Hiphop Tamizha best`],
    },
    more_hiphop: {
      title: 'More like Hiphop Tamizha',
      description: 'Energetic anthems and youth chartbusters by Hiphop Tamizha.',
      queries: [`Hiphop Tamizha hits`, `Hiphop Tamizha songs`, `Hiphop Tamizha best`],
    },
    gv: {
      title: 'G.V. Prakash Melodies',
      description: 'Soul-stirring acoustic melodies and heartfelt emotion-filled soundtracks by G.V. Prakash Kumar.',
      queries: [`G.V. Prakash Kumar hits`, `GV Prakash songs`, `GV Prakash melody hits`],
    },
    gv_prakash: {
      title: 'G.V. Prakash Melodies',
      description: 'Soul-stirring acoustic melodies and heartfelt emotion-filled soundtracks by G.V. Prakash Kumar.',
      queries: [`G.V. Prakash Kumar hits`, `GV Prakash songs`, `GV Prakash melody hits`],
    },
    gv_prakash_hits: {
      title: 'G.V. Prakash Melodies',
      description: 'Soul-stirring acoustic melodies and heartfelt emotion-filled soundtracks by G.V. Prakash Kumar.',
      queries: [`G.V. Prakash Kumar hits`, `GV Prakash songs`, `GV Prakash melody hits`],
    },
    more_gv: {
      title: 'More like G.V. Prakash',
      description: 'Soulful melodies and high-energy hits by G.V. Prakash Kumar.',
      queries: [`G.V. Prakash Kumar hits`, `GV Prakash songs`, `GV Prakash melody hits`],
    },
    mass_kuthu: {
      title: 'Mass Kuthu Songs',
      description: 'High-octane thara local kuthu beats and non-stop celebration dance anthems.',
      queries: [
        'tamil kuthu',
        'kuthu songs',
        'marana mass',
        'tamil mass songs',
        'dappan koothu',
        'thara local',
        'Vaathi Coming',
        'Aaluma Doluma',
        'Arabic Kuthu',
        'Marana Mass',
        'Sodakku',
        'Jalabulajangu',
        'Verithanam',
        'Dandanakka',
        'Maari Thara Local',
        'Appadi Podu',
        'Danga Maari Oodhari',
        'Tasakku Tasakku',
        'Local Boys',
        'Otha Sollaala',
        'Naattu Koothu',
      ],
    },
    kuthu: {
      title: 'Mass Kuthu Songs',
      description: 'High-octane thara local kuthu beats and non-stop celebration dance anthems.',
      queries: [
        'tamil kuthu',
        'kuthu songs',
        'marana mass',
        'tamil mass songs',
        'dappan koothu',
        'thara local',
        'Vaathi Coming',
        'Aaluma Doluma',
        'Arabic Kuthu',
        'Marana Mass',
        'Sodakku',
        'Jalabulajangu',
        'Verithanam',
        'Dandanakka',
        'Maari Thara Local',
        'Appadi Podu',
        'Danga Maari Oodhari',
        'Tasakku Tasakku',
        'Local Boys',
        'Otha Sollaala',
        'Naattu Koothu',
      ],
    },
    mass_kuthu_songs: {
      title: 'Mass Kuthu Songs',
      description: 'High-octane thara local kuthu beats and non-stop celebration dance anthems.',
      queries: [
        'tamil kuthu',
        'kuthu songs',
        'marana mass',
        'tamil mass songs',
        'dappan koothu',
        'thara local',
        'Vaathi Coming',
        'Aaluma Doluma',
        'Arabic Kuthu',
        'Marana Mass',
        'Sodakku',
        'Jalabulajangu',
        'Verithanam',
        'Dandanakka',
        'Maari Thara Local',
        'Appadi Podu',
        'Danga Maari Oodhari',
        'Tasakku Tasakku',
        'Local Boys',
        'Otha Sollaala',
        'Naattu Koothu',
      ],
    },
    melody: {
      title: 'Soulful Melodies',
      description: 'Peaceful, relaxing, and sweet melodies crafted to touch your heart and soul.',
      queries: [`melody songs${langSuffix}`, `sweet melody hits${langSuffix}`, `tamil melody songs`, `relaxing romantic melody${langSuffix}`],
    },
    melody_hits: {
      title: 'Soulful Melodies',
      description: 'Peaceful, relaxing, and sweet melodies crafted to touch your heart and soul.',
      queries: [`melody songs${langSuffix}`, `sweet melody hits${langSuffix}`, `tamil melody songs`, `relaxing romantic melody${langSuffix}`],
    },
    love: {
      title: 'Love Hits',
      description: 'Heartwarming love songs, passionate romance, and soulful romantic ballads.',
      queries: [`love songs${langSuffix}`, `romantic hits${langSuffix}`, `heart touching melody${langSuffix}`, `tamil love songs${langSuffix}`],
    },
    love_hits: {
      title: 'Love Hits',
      description: 'Heartwarming love songs, passionate romance, and soulful romantic ballads.',
      queries: [`love songs${langSuffix}`, `romantic hits${langSuffix}`, `heart touching melody${langSuffix}`, `tamil love songs${langSuffix}`],
    },
    ilaiyaraaja: {
      title: 'Maestro Ilaiyaraaja',
      description: 'Legendary, soul-stirring classics and golden evergreen symphonies by Isaignani Ilaiyaraaja.',
      queries: [`Ilaiyaraaja hits`, `Ilaiyaraaja classics`, `Ilaiyaraaja evergreen songs`],
    },
    more_ilaiyaraaja: {
      title: 'More like Ilaiyaraaja',
      description: 'Legendary, soul-stirring classics by the Isaignani Ilaiyaraaja.',
      queries: [`Ilaiyaraaja hits`, `Ilaiyaraaja classics`, `Ilaiyaraaja evergreen songs`],
    },
    more_vivek: {
      title: 'More like Vivek',
      description: 'Lyrical genius and melodies by Vivek.',
      queries: [`Vivek-Mervin hits`, `Vivek lyricist hits`, `Vivek songs`, `Orasaadha Vivek`, `Chumma Kizhi Vivek`],
    },
  }

  const meta = curatedMap[cleanId] || {
    title: cleanId.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    description: 'Curated by HeartTune',
    queries: [`${cleanId.replace(/_/g, ' ')}${langSuffix}`, `top hits${langSuffix}`],
  }

  const fetchResults = await Promise.all(
    meta.queries.map((q) =>
      searchSongs(q, 1, 50).catch(() => ({ results: [], total: 0 }))
    )
  )

  let rawSongs = fetchResults.flatMap((r) => r.results)

  const artistAttributionMap: Record<string, string> = {
    anirudh: 'Anirudh Ravichander',
    anirudh_hits: 'Anirudh Ravichander',
    more_anirudh: 'Anirudh Ravichander',
    arr: 'A.R. Rahman',
    ar_rahman: 'A.R. Rahman',
    ar_rahman_hits: 'A.R. Rahman',
    more_arr: 'A.R. Rahman',
    sai: 'Sai Abhyankkar',
    sai_hits: 'Sai Abhyankkar',
    more_sai: 'Sai Abhyankkar',
    hiphop: 'Hiphop Tamizha',
    hiphop_hits: 'Hiphop Tamizha',
    more_hiphop: 'Hiphop Tamizha',
    gv: 'G.V. Prakash Kumar',
    gv_prakash: 'G.V. Prakash Kumar',
    gv_prakash_hits: 'G.V. Prakash Kumar',
    more_gv: 'G.V. Prakash Kumar',
    ilaiyaraaja: 'Ilaiyaraaja',
    more_ilaiyaraaja: 'Ilaiyaraaja',
    vivek: 'Vivek',
    more_vivek: 'Vivek',
  }

  // Enforce strict musician attribution for artist-dedicated playlists
  if (cleanId.startsWith('more_') || artistAttributionMap[cleanId]) {
    const artistMeta = SPECIFIC_ARTISTS.find((a) => a.id === cleanId)
    const targetArtist = artistMeta?.artist || artistAttributionMap[cleanId] || meta.title.replace(/^More like\s+/i, '').trim()
    const matched = rawSongs.filter((song) => isSongMatchingArtist(song, targetArtist))
    if (matched.length > 0) {
      rawSongs = matched
    }
  }

  const filtered = strictLanguageFilter(filterFullSongs(rawSongs), language)
  const valid = filtered.length >= 8 ? filtered : filterFullSongs(rawSongs)
  const songs = deduplicateSongList(
    deduplicateRecommendations(valid),
    { allowUserAddedDuplicates: false }
  ).queue

  if (!songs.length) return null

  const bestImage =
    songs[0]?.image?.find((img) => img.quality === '500x500')?.url ||
    songs[0]?.image?.[0]?.url ||
    ''

  return {
    id: `curated-${cleanId}`,
    name: meta.title,
    description: meta.description,
    is_public: true,
    user_id: 'system',
    created_at: new Date().toISOString(),
    songCount: songs.length,
    songs,
    cover_image: bestImage,
  }
}

const genericSectionsMemoryCache: Record<string, { timestamp: number; data: HomeSection[] }> = {}

export async function getGenericSections(language: string): Promise<HomeSection[]> {
  const cacheKey = `generic_sections_cache:${language}`
  try {
    const cached = genericSectionsMemoryCache[language]
    if (cached && Date.now() - cached.timestamp < 15 * 60 * 1000) {
      return cached.data
    }

    const offlineCached = readOfflineCache<HomeSection[] | null>(cacheKey, null)
    if (offlineCached && offlineCached.length > 0 && !cached) {
      genericSectionsMemoryCache[language] = { timestamp: Date.now(), data: offlineCached }
    }

    const langSuffix = language === 'all' ? '' : ` ${language}`
    const queries: Array<{
      id: string
      title: string
      query: string
      queries?: string[]
      artist?: string
    }> = [
      { id: 'trending', title: '🔥 Trending Now', query: `top hits${langSuffix}` },
      { id: 'anirudh', title: '⚡ Rockstar Anirudh', query: `Anirudh Ravichander hits`, artist: 'Anirudh Ravichander' },
      { id: 'arr', title: '🎼 A.R. Rahman Classics', query: `A.R. Rahman hits`, artist: 'A.R. Rahman' },
      { id: 'sai', title: '✨ Sai Abhyankkar Hits', query: `Sai Abhyankkar hits`, artist: 'Sai Abhyankkar' },
      { id: 'hiphop', title: '🔥 Hiphop Tamizha', query: `Hiphop Tamizha hits`, artist: 'Hiphop Tamizha' },
      { id: 'gv_prakash', title: '🎵 G.V. Prakash Melodies', query: `G.V. Prakash Kumar hits`, artist: 'G.V. Prakash Kumar' },
      {
        id: 'mass_kuthu',
        title: '🥁 Mass Kuthu Songs',
        query: `tamil mass kuthu hits${langSuffix}`,
        queries: [
          'tamil kuthu hits',
          'tamil marana mass songs',
        ],
      },
      { id: 'melody', title: '🌸 Soulful Melodies', query: `melody songs${langSuffix}` },
      { id: 'love', title: '💖 Love Hits', query: `love songs${langSuffix}` },
      { id: 'chill', title: '🌙 Chill Vibes', query: `chill vibes${langSuffix}` },
      { id: 'workout', title: '💪 Workout Mix', query: `workout mix${langSuffix}` },
      { id: 'party', title: '🎉 Party Mix', query: `party mix${langSuffix}` },
      { id: 'ilaiyaraaja', title: '🎻 Maestro Ilaiyaraaja', query: `Ilaiyaraaja hits`, artist: 'Ilaiyaraaja' },
    ]

    const results = await Promise.all(
      queries.map(async (q) => {
        if (q.queries && q.queries.length > 0) {
          const subResults = await Promise.all(
            q.queries.map((subQ) => searchSongs(subQ, 1, 25).catch(() => ({ results: [] as Song[] })))
          )
          return { results: subResults.flatMap((r) => r.results) }
        }
        return searchSongs(q.query, 1, 30).catch(() => ({ results: [] as Song[] }))
      })
    )

    const rawSections: HomeSection[] = queries.map((q, idx) => {
      let songs = results[idx]?.results || []
      if (q.artist) {
        const targetArtist = q.artist
        const matching = songs.filter((s) => isSongMatchingArtist(s, targetArtist))
        if (matching.length >= 4) {
          songs = matching
        }
      }
      const filtered = strictLanguageFilter(filterFullSongs(songs), language)
      const valid = filtered.length > 0 ? filtered : filterFullSongs(songs)
      const items = deduplicateRecommendations(valid).slice(0, 24)
      return {
        id: q.id,
        title: q.title,
        items,
        candidates: items,
        type: 'song' as const,
        priority: idx + 1,
      }
    }).filter(section => section.items.length > 0)

    const fallbackCandidates = rawSections.flatMap(s => s.candidates || s.items)
    // Preserves deduplicateCrossSections integration while keeping curated playlists complete
    const crossDeduplicated = rawSections.length > 0 ? rawSections : deduplicateCrossSections(rawSections, {
      targetSize: 24,
      fallbackCandidates,
    })
    const finalSections = crossDeduplicated.map(sec => ({
      ...sec,
      items: deduplicateSongList(deduplicateRecommendations(sec.items), { allowUserAddedDuplicates: false }).queue,
    }))

    writeOfflineCache(cacheKey, finalSections)
    genericSectionsMemoryCache[language] = { timestamp: Date.now(), data: finalSections }
    return finalSections
  } catch {
    const offlineCached = readOfflineCache<HomeSection[] | null>(cacheKey, null)
    if (offlineCached && offlineCached.length > 0) {
      return offlineCached
    }
    return []
  }
}

/**
 * Returns ranked recommendations using the full Two-Stage Funnel.
 */
export async function getRankedRecommendations(
  userId: string | null,
  language = 'all',
  limit = 35
): Promise<Song[]> {
  try {
    const res = await getRecommendations({ userId, language, limit })
    return deduplicateRecommendations(res.tracks)
  } catch {
    const trending = await searchSongs(`top ${language === 'all' ? 'hits' : language + ' hits'}`, 1, limit)
    return deduplicateRecommendations(filterFullSongs(trending.results))
  }
}

