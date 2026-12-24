import { useState, useEffect, useRef, useCallback } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Search as SearchIcon,
  Music,
  Disc,
  Mic,
  ListMusic,
  Globe2,
  X,
  Sparkles,
  ArrowLeft,
  PlusCircle,
} from 'lucide-react'
import {
  ensureMinimumSongs,
  searchSongs,
  searchRelatedSongs,
  searchAlbumSongs,
  searchAlbums,
  searchArtists,
  getSongSuggestions,
  getArtistNames,
  filterFullSongs,
  preferLanguageSongs,
} from '../api/saavn'
import type { Song, Album, Artist, Playlist, UserPlaylist } from '../types'
import SongRow from '../components/SongRow'
import AlbumCard from '../components/AlbumCard'
import ArtistCard from '../components/ArtistCard'
import PlaylistCard from '../components/PlaylistCard'
import TopResultCard from '../components/TopResultCard'
import AddToPlaylistModal from '../components/AddToPlaylistModal'
import ErrorBoundary from '../components/ErrorBoundary'
import type { TopResult, HybridSearchResponse } from '../lib/search/types'
import { useLanguage, type AppLanguage } from '../context/LanguageContext'
import { usePlayer } from '../context/PlayerContext'
import SongArtwork from '../components/SongArtwork'
import { getArtworkUrl, getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from '../components/ArtworkImage'
import { useAuth } from '../hooks/useAuth'
import { addSearchHistory } from '../services/searchHistoryService'
import { executeHybridSearch } from '../lib/search/hybridSearchEngine'
import { rankSongCandidates, ensurePlayableCandidates } from '../lib/search/canonicalSongMatcher'
import { recordInteraction } from '../lib/interaction/interactionService'

type Tab = 'all' | 'songs' | 'artists' | 'albums' | 'playlists'
const recentSearchesKey = (userId?: string) => `hearttune_recent_searches:${userId || 'guest'}`

interface SearchResultPayload extends Partial<HybridSearchResponse> {
  success?: boolean
  results?: Song[]
}

interface CachedSearchResults {
  topResult: TopResult | null
  songs: Song[]
  artists: Artist[]
  albums: Album[]
  playlists: (Playlist | UserPlaylist)[]
  relatedSongs: Song[]
  timestamp: number
}

const searchMemoryCache = new Map<string, CachedSearchResults>()
const MAX_SEARCH_CACHE = 50

function setInSearchCache(key: string, results: CachedSearchResults) {
  if (searchMemoryCache.size >= MAX_SEARCH_CACHE) {
    const oldestKey = searchMemoryCache.keys().next().value
    if (oldestKey) searchMemoryCache.delete(oldestKey)
  }
  searchMemoryCache.set(key, results)
}

interface RecentSearchItem {
  id: string
  kind: 'song' | 'album' | 'query'
  title: string
  subtitle: string
  imageUrl: string
  query: string
  song?: Song
}

function decodeHtmlEntities(value?: string | null): string {
  if (!value) return ''
  if (typeof window === 'undefined') return value

  const textarea = document.createElement('textarea')
  textarea.innerHTML = value
  return textarea.value.replace(/•|·|â€¢|Â·/g, '\u2022')
}

function buildSongRecentItem(song: Song, query?: string): RecentSearchItem {
  const songName = song?.name || ''
  return {
    id: `song-${song?.id || 'unknown'}`,
    kind: 'song',
    title: decodeHtmlEntities(songName),
    subtitle: `Song • ${getArtistNames(song)}`,
    imageUrl: getArtworkUrl(song?.image, '150x150'),
    query: decodeHtmlEntities(query || songName),
    song,
  }
}

function buildAlbumRecentItem(album?: Album | null, query?: string): RecentSearchItem {
  if (!album) {
    return {
      id: `query-${query || 'search'}`,
      kind: 'query',
      title: decodeHtmlEntities(query || ''),
      subtitle: 'Search',
      imageUrl: '',
      query: decodeHtmlEntities(query || ''),
    }
  }
  const rawAlbum = album as unknown as Record<string, unknown>
  const artists = Array.isArray(album.artists?.primary)
    ? album.artists.primary.map((artist) => (typeof artist === 'string' ? artist : artist?.name || '')).filter(Boolean).join(', ')
    : typeof rawAlbum.artists === 'string'
    ? rawAlbum.artists
    : ''
  const albumName = album.name || ''
  return {
    id: `album-${album.id || 'unknown'}`,
    kind: 'album',
    title: decodeHtmlEntities(albumName),
    subtitle: artists ? `Album • ${artists}` : 'Album',
    imageUrl: getArtworkUrl(album.image, '150x150'),
    query: decodeHtmlEntities(query || albumName),
  }
}

function normalizeRecentSearches(value: unknown): RecentSearchItem[] {
  if (!Array.isArray(value)) return []

  return value
    .map((item, index) => {
      if (typeof item === 'string') {
        const title = decodeHtmlEntities(item)
        return {
          id: `query-${title}-${index}`,
          kind: 'query' as const,
          title,
          subtitle: 'Search',
          imageUrl: '',
          query: title,
        }
      }

      if (!item || typeof item !== 'object') return null

      const candidate = item as Partial<RecentSearchItem>
      const queryStr = String(candidate.query || candidate.title || '')
      const titleStr = String(candidate.title || candidate.query || '')
      if (!titleStr && !queryStr) return null

      return {
        id: candidate.id || `query-${queryStr}-${index}`,
        kind: candidate.kind === 'song' || candidate.kind === 'album' ? candidate.kind : 'query',
        title: decodeHtmlEntities(titleStr),
        subtitle: candidate.subtitle || 'Search',
        imageUrl: candidate.imageUrl || '',
        query: decodeHtmlEntities(queryStr),
        song: candidate.song,
      }
    })
    .filter((item): item is RecentSearchItem => Boolean(item))
}

export default function Search() {
  const { user } = useAuth()
  const recentsKey = recentSearchesKey(user?.id)
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const initialQ = params.get('q') || ''
  const [query, setQuery] = useState(initialQ)
  const [activeTab, setActiveTab] = useState<Tab>('all')
  const [topResult, setTopResult] = useState<TopResult | null>(null)
  const [songs, setSongs] = useState<Song[]>([])
  const [artists, setArtists] = useState<Artist[]>([])
  const [albums, setAlbums] = useState<Album[]>([])
  const [playlists, setPlaylists] = useState<(Playlist | UserPlaylist)[]>([])
  const [relatedSongs, setRelatedSongs] = useState<Song[]>([])
  const [suggestions, setSuggestions] = useState<Song[]>([])
  const [loading, setLoading] = useState(false)
  const [suggestLoading, setSuggestLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [activeSuggestion, setActiveSuggestion] = useState(-1)
  const [isAddToPlaylistModalOpen, setIsAddToPlaylistModalOpen] = useState(false)
  const [selectedSongForPlaylist, setSelectedSongForPlaylist] = useState<Song | null>(null)
  const [recentSearches, setRecentSearches] = useState<RecentSearchItem[]>(() => {
    if (typeof window === 'undefined') return []

    try {
      return normalizeRecentSearches(JSON.parse(localStorage.getItem(recentsKey) || '[]'))
    } catch {
      return []
    }
  })
  const { language, setLanguage, languages } = useLanguage()
  const { playSongFromSearch, currentSong } = usePlayer()
  const searchWrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const searchAbortRef = useRef<AbortController | null>(null)
  const searchRequestRef = useRef(0)
  const suggestionRequestRef = useRef(0)
  const lastSearchQueryRef = useRef('')
  const seenUrlQueryRef = useRef('')
  const ownUrlQueryRef = useRef('')
  const lastSearchLanguageRef = useRef(language)

  const handleBack = useCallback(() => {
    if (query.trim().length > 0 || searched) {
      setQuery('')
      setShowSuggestions(false)
      setSearched(false)
      setParams({}, { replace: true })
      setSongs([])
      setArtists([])
      setAlbums([])
      setPlaylists([])
      setRelatedSongs([])
      setTopResult(null)
    } else {
      navigate(-1)
    }
  }, [navigate, query, searched, setParams])

  const handleClearQuery = useCallback(() => {
    setQuery('')
    setShowSuggestions(false)
    setSearched(false)
    setParams({}, { replace: true })
    setSongs([])
    setArtists([])
    setAlbums([])
    setPlaylists([])
    setRelatedSongs([])
    setTopResult(null)
    inputRef.current?.focus()
  }, [setParams])

  const handleAddToPlaylist = useCallback((e: React.MouseEvent, song?: Song) => {
    e.stopPropagation()
    if (!song) return
    setSelectedSongForPlaylist(song)
    setIsAddToPlaylistModalOpen(true)
  }, [])

  const saveRecentSearchItem = useCallback((item: RecentSearchItem) => {
    if (!item || !item.id) return
    setRecentSearches((prev) => {
      const itemQuery = (item.query || '').toLowerCase()
      const itemTitle = (item.title || '').toLowerCase()
      const next = [
        item,
        ...prev.filter(
          (entry) =>
            entry &&
            entry.id !== item.id &&
            (entry.query || '').toLowerCase() !== itemQuery &&
            (entry.title || '').toLowerCase() !== itemTitle
        ),
      ].slice(0, 8)

      try {
        localStorage.setItem(recentsKey, JSON.stringify(next))
      } catch (err) {
        console.warn('Failed to save recent search to localStorage', err)
      }
      return next
    })
  }, [recentsKey])

  const removeRecentSearchItem = useCallback((id: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item.id !== id)
      localStorage.setItem(recentsKey, JSON.stringify(next))
      return next
    })
  }, [recentsKey])

  /** Search history feeds the recommendations, so only what the listener chose goes in. */
  const saveSearch = useCallback((q: string) => {
    const trimmed = decodeHtmlEntities(q).trim()
    if (trimmed && user?.id && navigator.onLine) {
      void addSearchHistory(user.id, trimmed)
    }
  }, [user])

  const saveOpenedResult = (kind: TopResult['type'], item?: Song | Album | Artist | Playlist | UserPlaylist) => {
    const q = query.trim()
    saveSearch(q)
    if (kind === 'song' && item) saveRecentSearchItem(buildSongRecentItem(item as Song, q))
    else if (kind === 'album' && item) saveRecentSearchItem(buildAlbumRecentItem(item as Album, q))
    else saveRecentSearchItem(buildAlbumRecentItem(null, q))
  }

  const playResult = (song: Song, list: Song[]) => {
    saveOpenedResult('song', song)
    playSongFromSearch(song, list)
  }

  const doSearch = useCallback(async (q: string, { live = false, updateUrl = false, submitted = false } = {}) => {
    const trimmed = decodeHtmlEntities(q).trim()
    if (!trimmed) return

    // A submitted search goes into Recents as the thing it found.
    const saveFound = (top?: TopResult | null, firstSong?: Song, firstAlbum?: Album) => {
      if (!submitted) return
      const song = top ? top.song || (top.type === 'song' ? (top.item as Song) : undefined) : firstSong
      const album = top ? top.album || (top.type === 'album' ? (top.item as Album) : undefined) : firstAlbum
      saveRecentSearchItem(song ? buildSongRecentItem(song, trimmed) : buildAlbumRecentItem(album, trimmed))
    }

    const requestId = searchRequestRef.current + 1
    searchRequestRef.current = requestId
    searchAbortRef.current?.abort()
    const controller = new AbortController()
    searchAbortRef.current = controller
    lastSearchQueryRef.current = trimmed
    lastSearchLanguageRef.current = language
    setSearched(true)
    if (!live) {
      setShowSuggestions(false)
    }
    if (updateUrl) {
      ownUrlQueryRef.current = trimmed
      setParams({ q: trimmed }, { replace: true })
    }

    // Check in-memory search cache for instant return
    const cacheKey = `${user?.id}:${trimmed.toLowerCase()}:${language}`
    const cached = searchMemoryCache.get(cacheKey)
    if (cached) {
      setTopResult(cached.topResult)
      setSongs(cached.songs)
      setArtists(cached.artists)
      setAlbums(cached.albums)
      setPlaylists(cached.playlists)
      setRelatedSongs(cached.relatedSongs)
      setLoading(false)
      // If cached less than 10 minutes ago, return early
      if (Date.now() - cached.timestamp < 10 * 60 * 1000) {
        saveFound(cached.topResult, cached.songs[0], cached.albums[0])
        return
      }
    } else {
      setLoading(true)
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      try {
        const { searchDownloadedContent } = await import('../utils/downloads')
        const offlineResults = await searchDownloadedContent(trimmed)
        if (requestId !== searchRequestRef.current) return
        setSongs(offlineResults.songs)
        setAlbums(offlineResults.albums)
        setArtists([])
        setPlaylists([])
        setRelatedSongs([])
        if (offlineResults.songs.length > 0) {
          setTopResult({
            type: 'song',
            id: offlineResults.songs[0].id,
            title: decodeHtmlEntities(offlineResults.songs[0].name),
            subtitle: `Song • ${getArtistNames(offlineResults.songs[0])}`,
            imageUrl: getArtworkUrl(offlineResults.songs[0].image, '500x500'),
            item: offlineResults.songs[0],
            song: offlineResults.songs[0],
            confidence: 0.9,
            reason: 'Downloaded track match',
          })
        } else if (offlineResults.albums.length > 0) {
          setTopResult({
            type: 'album',
            id: offlineResults.albums[0].id,
            title: decodeHtmlEntities(offlineResults.albums[0].name),
            subtitle: 'Album',
            imageUrl: getArtworkUrl(offlineResults.albums[0].image, '500x500'),
            item: offlineResults.albums[0],
            confidence: 0.85,
            reason: 'Downloaded album match',
          })
        } else {
          setTopResult(null)
        }
      } catch (err) {
        console.warn('Failed local offline search:', err)
        if (requestId !== searchRequestRef.current) return
        setSongs([])
        setAlbums([])
        setArtists([])
        setPlaylists([])
        setRelatedSongs([])
        setTopResult(null)
      } finally {
        if (requestId === searchRequestRef.current) {
          setLoading(false)
        }
      }
      return
    }

    try {
      // 1. Try unified server-side hybrid search endpoint first for speed & efficiency
      let searchRes: SearchResultPayload | null = null
      try {
        const apiUrl = `/api/search?q=${encodeURIComponent(trimmed)}&language=${encodeURIComponent(language)}${user?.id ? `&user_id=${encodeURIComponent(user.id)}` : ''}&limit=24`
        const apiResponse = await fetch(apiUrl, { signal: controller.signal })
        if (apiResponse.ok) {
          const apiJson = (await apiResponse.json()) as SearchResultPayload
          if (apiJson.success && (Array.isArray(apiJson.songs) || Array.isArray(apiJson.results))) {
            searchRes = apiJson
          }
        }
      } catch {
        // Fall back to client-side engine if server route failed
      }

      // A newer search has taken over.
      if (requestId !== searchRequestRef.current) return

      // 2. Direct client-side hybrid search engine fallback
      if (!searchRes) {
        searchRes = await executeHybridSearch({
          query: trimmed,
          userId: user?.id,
          language,
          limit: 24,
        })
      }

      if (requestId !== searchRequestRef.current) return
      setTopResult(searchRes.top_result || null)
      const safeSongs = (searchRes.songs || searchRes.results || []).filter(
        (s): s is Song => Boolean(s && (s.id || s.name))
      )
      const safeArtists = (searchRes.artists || []).filter(
        (a): a is Artist => Boolean(a && (a.id || a.name))
      )
      const safeAlbums = (searchRes.albums || []).filter(
        (a): a is Album => Boolean(a && (a.id || a.name))
      )
      const safePlaylists = (searchRes.playlists || []).filter(
        (p): p is Playlist | UserPlaylist => Boolean(p && (p.id || (p as Playlist).name))
      )
      const safeRelated = (searchRes.related_songs || []).filter(
        (s): s is Song => Boolean(s && (s.id || s.name))
      )

      setSongs(safeSongs)
      setArtists(safeArtists)
      setAlbums(safeAlbums)
      setPlaylists(safePlaylists)
      setRelatedSongs(safeRelated)

      setInSearchCache(cacheKey, {
        topResult: searchRes.top_result || null,
        songs: safeSongs,
        artists: safeArtists,
        albums: safeAlbums,
        playlists: safePlaylists,
        relatedSongs: safeRelated,
        timestamp: Date.now(),
      })

      saveFound(searchRes.top_result, safeSongs[0], safeAlbums[0])
    } catch {
      try {
        const settledFallback = await Promise.allSettled([
          searchSongs(trimmed, 1, 24),
          searchRelatedSongs(trimmed, 16),
          searchAlbums(trimmed, 1, 12),
          searchAlbumSongs(trimmed, language, 24),
          searchArtists(trimmed, 1, 12),
        ])
        const s = settledFallback[0].status === 'fulfilled' ? settledFallback[0].value : { results: [], total: 0 }
        const related = settledFallback[1].status === 'fulfilled' ? settledFallback[1].value : { results: [], total: 0 }
        const a = settledFallback[2].status === 'fulfilled' ? settledFallback[2].value : { results: [], total: 0 }
        const albumSongs = settledFallback[3].status === 'fulfilled' ? settledFallback[3].value : []
        const art = settledFallback[4].status === 'fulfilled' ? settledFallback[4].value : { results: [], total: 0 }
        const primarySongs = filterFullSongs(s.results)
        const relatedSongsList = filterFullSongs(related.results)
        const soundtrackSongs = filterFullSongs(albumSongs)
        const rawFinalSongs = ensureMinimumSongs(
          [...soundtrackSongs, ...primarySongs],
          relatedSongsList,
          16
        ).filter((song) => Boolean(song && (song.id || song.name)))
        const ranked = rankSongCandidates(rawFinalSongs, trimmed, { language })
        const playable = await ensurePlayableCandidates(ranked, 24)
        const topCanonical = playable[0]
        const languagePreferred = preferLanguageSongs(playable, language)
        const finalSongs = topCanonical && (!languagePreferred[0] || languagePreferred[0].id !== topCanonical.id)
          ? [topCanonical, ...languagePreferred.filter((s) => s.id !== topCanonical.id)]
          : languagePreferred

        if (requestId !== searchRequestRef.current) return
        setSongs(finalSongs)
        setAlbums((a.results || []).filter((item) => Boolean(item && (item.id || item.name))))
        setArtists((art.results || []).filter((item) => Boolean(item && (item.id || item.name))))
        setPlaylists([])
        setRelatedSongs(relatedSongsList.slice(0, 8).filter((song) => Boolean(song && (song.id || song.name))))

        if (finalSongs[0]) {
          setTopResult({
            type: 'song',
            id: finalSongs[0].id,
            title: decodeHtmlEntities(finalSongs[0].name),
            subtitle: `Song • ${getArtistNames(finalSongs[0])}`,
            imageUrl: getArtworkUrl(finalSongs[0].image, '500x500'),
            item: finalSongs[0],
            song: finalSongs[0],
            confidence: 0.85,
            reason: 'Primary song match',
          })
        } else if (art.results?.[0]) {
          setTopResult({
            type: 'artist',
            id: art.results[0].id,
            title: decodeHtmlEntities(art.results[0].name),
            subtitle: 'Artist',
            imageUrl: getArtworkUrl(art.results[0].image, '500x500'),
            artist: art.results[0],
            item: art.results[0],
            confidence: 0.8,
            reason: 'Artist match',
          })
        } else if (a.results?.[0]) {
          setTopResult({
            type: 'album',
            id: a.results[0].id,
            title: decodeHtmlEntities(a.results[0].name),
            subtitle: 'Album',
            imageUrl: getArtworkUrl(a.results[0].image, '500x500'),
            album: a.results[0],
            item: a.results[0],
            confidence: 0.75,
            reason: 'Album match',
          })
        } else {
          setTopResult(null)
        }

        saveFound(null, finalSongs[0], a.results?.[0])
        searchMemoryCache.set(cacheKey, {
          topResult: finalSongs[0] ? {
            type: 'song',
            id: finalSongs[0].id,
            title: decodeHtmlEntities(finalSongs[0].name),
            subtitle: `Song • ${getArtistNames(finalSongs[0])}`,
            imageUrl: getArtworkUrl(finalSongs[0].image, '500x500'),
            item: finalSongs[0],
            song: finalSongs[0],
            confidence: 0.85,
            reason: 'Primary song match',
          } : null,
          songs: finalSongs,
          artists: (art.results || []).filter((item) => Boolean(item && (item.id || item.name))),
          albums: (a.results || []).filter((item) => Boolean(item && (item.id || item.name))),
          playlists: [],
          relatedSongs: relatedSongsList.slice(0, 8).filter((song) => Boolean(song && (song.id || song.name))),
          timestamp: Date.now(),
        })
      } catch {
        if (requestId !== searchRequestRef.current) return
        setSongs([])
        setAlbums([])
        setArtists([])
        setPlaylists([])
        setRelatedSongs([])
        setTopResult(null)
      }
    } finally {
      if (requestId === searchRequestRef.current) {
        setLoading(false)
      }
    }
  }, [language, saveRecentSearchItem, setParams, user])

  // A search in the address bar that didn't come from the box. It only counts when it changes, so
  // that it doesn't replace what is being typed.
  useEffect(() => {
    if (initialQ === seenUrlQueryRef.current) return
    seenUrlQueryRef.current = initialQ
    const isOwn = initialQ === ownUrlQueryRef.current
    ownUrlQueryRef.current = ''
    if (initialQ && !isOwn && initialQ !== lastSearchQueryRef.current) {
      setQuery(initialQ)
      void doSearch(initialQ)
    }
  }, [doSearch, initialQ])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setShowSuggestions(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    const trimmed = query.trim()
    const requestId = suggestionRequestRef.current + 1
    suggestionRequestRef.current = requestId
    if (!trimmed) {
      searchRequestRef.current += 1
      searchAbortRef.current?.abort()
      lastSearchQueryRef.current = ''
      setLoading(false)
      setSuggestions([])
      setSuggestLoading(false)
      setSearched(false)
      setSongs([])
      setArtists([])
      setAlbums([])
      setPlaylists([])
      setRelatedSongs([])
      setTopResult(null)
      return
    }

    setSuggestLoading(true)
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && !navigator.onLine) {
        try {
          const { searchDownloadedContent } = await import('../utils/downloads')
          const offlineResults = await searchDownloadedContent(trimmed)
          if (requestId !== suggestionRequestRef.current) return
          setSuggestions(offlineResults.songs.slice(0, 8))
          setActiveSuggestion(-1)
        } catch {
          if (requestId !== suggestionRequestRef.current) return
          setSuggestions([])
        } finally {
          if (requestId === suggestionRequestRef.current) {
            setSuggestLoading(false)
          }
        }
        return
      }

      // Launch suggestions in parallel with main search for instant results
      void getSongSuggestions(trimmed, 8, language, controller.signal)
        .then((results) => {
          if (requestId === suggestionRequestRef.current) {
            setSuggestions(preferLanguageSongs(results, language))
            setActiveSuggestion(-1)
          }
        })
        .catch(() => {
          if (requestId === suggestionRequestRef.current) {
            setSuggestions([])
          }
        })
        .finally(() => {
          if (requestId === suggestionRequestRef.current) {
            setSuggestLoading(false)
          }
        })

      // Live search as user types: automatically update main page results without clobbering input or query params
      const isShown = trimmed === lastSearchQueryRef.current && language === lastSearchLanguageRef.current
      const isNewLanguage = trimmed === lastSearchQueryRef.current
      if ((trimmed.length >= 2 || isNewLanguage) && !isShown) {
        void doSearch(trimmed, { live: true })
      }
    }, 350)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, language, doSearch])

  const selectSuggestion = (song: Song) => {
    const decodedName = decodeHtmlEntities(song.name)
    saveRecentSearchItem(buildSongRecentItem(song, decodedName))
    setQuery(decodedName)
    setShowSuggestions(false)
    if (user?.id) {
      recordInteraction({
        userId: user.id,
        trackId: song.id,
        eventType: 'search_click',
        song,
      })
    }
    saveSearch(decodedName)
    void doSearch(decodedName, { updateUrl: true })
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (activeSuggestion >= 0 && suggestions[activeSuggestion]) {
      selectSuggestion(suggestions[activeSuggestion])
      return
    }
    saveSearch(query)
    void doSearch(query, { updateUrl: true, submitted: true })
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showSuggestions || !suggestions.length) return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveSuggestion((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveSuggestion((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1))
    } else if (e.key === 'Escape') {
      setShowSuggestions(false)
      setActiveSuggestion(-1)
    }
  }

  const handleRecentSearchClick = (item: RecentSearchItem) => {
    saveRecentSearchItem(item)
    saveSearch(item.query)

    if (item.kind === 'song' && item.song) {
      setQuery(item.query)
      playSongFromSearch(item.song)
      return
    }

    setQuery(item.query)
    void doSearch(item.query, { updateUrl: true })
  }

  const allCount = songs.length + artists.length + albums.length + playlists.length

  const tabs: { id: Tab; label: string; icon: typeof Music; count: number }[] = [
    { id: 'all', label: 'All', icon: Sparkles, count: allCount },
    { id: 'songs', label: 'Songs', icon: Music, count: songs.length },
    { id: 'artists', label: 'Artists', icon: Mic, count: artists.length },
    { id: 'albums', label: 'Albums', icon: Disc, count: albums.length },
    { id: 'playlists', label: 'Playlists', icon: ListMusic, count: playlists.length },
  ]

  const visibleTabs = tabs.filter((t) => t.id === 'all' || t.count > 0)
  const showDropdown = showSuggestions && query.trim().length > 0

  return (
    <div className="page search-page">
      <div className="search-top-header">
        <button
          type="button"
          className="search-back-btn"
          aria-label="Go back"
          onClick={handleBack}
        >
          <ArrowLeft size={24} />
        </button>

        <div className="search-bar-wrap" ref={searchWrapRef}>
          <motion.form
            className="search-bar"
            onSubmit={handleSubmit}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <input
              ref={inputRef}
              type="text"
              placeholder="What do you want to listen to?"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setShowSuggestions(true)
              }}
              onFocus={() => query.trim() && setShowSuggestions(true)}
              onKeyDown={handleKeyDown}
              autoFocus
              autoComplete="off"
              role="combobox"
              aria-expanded={showDropdown}
              aria-autocomplete="list"
            />
            {query.length > 0 && (
              <button
                type="button"
                className="search-clear-btn"
                aria-label="Clear search query"
                onClick={handleClearQuery}
              >
                <X size={18} />
              </button>
            )}
            <div className="lang-select">
              <Globe2 size={16} />
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as AppLanguage)}
                aria-label="Select language"
              >
                {languages.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
          </motion.form>

        <AnimatePresence>
          {showDropdown && (
            <motion.div
              className="search-suggestions"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.15 }}
            >
              {suggestLoading ? (
                <div className="suggestion-status">Searching...</div>
              ) : suggestions.length === 0 ? (
                <div className="suggestion-status">No suggestions found</div>
              ) : (
                suggestions.map((song, i) => (
                  <div
                    key={`${song.id}-${i}`}
                    role="button"
                    tabIndex={0}
                    className={`suggestion-item ${activeSuggestion === i ? 'active' : ''}`}
                    onMouseEnter={() => setActiveSuggestion(i)}
                    onClick={() => selectSuggestion(song)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        void selectSuggestion(song)
                      }
                    }}
                  >
                    <SongArtwork images={song.image} alt={`${song.name} album artwork`} className="suggestion-thumb" size="150x150" songId={song.id} />
                    <div className="suggestion-info">
                      <span className="suggestion-title">{song.name}</span>
                      <span className="suggestion-artist">{getArtistNames(song)}</span>
                    </div>
                    <button
                      type="button"
                      className="suggestion-play"
                      title="Play now"
                      onClick={(e) => {
                        e.stopPropagation()
                        setShowSuggestions(false)
                        saveSearch(song.name)
                        saveRecentSearchItem(buildSongRecentItem(song))
                        playSongFromSearch(song, suggestions)
                      }}
                    >
                      <Music size={16} />
                    </button>
                  </div>
                ))
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>

      {searched && (
        <div className="search-tabs">
          {visibleTabs.map(({ id, label, icon: Icon, count }) => (
            <button
              key={id}
              className={`search-tab ${activeTab === id ? 'active' : ''}`}
              onClick={() => setActiveTab(id)}
            >
              <Icon size={18} />
              {label}
              {id !== 'all' && <span className="tab-count">{count}</span>}
            </button>
          ))}
        </div>
      )}

      <ErrorBoundary name="SearchResults">
        {loading ? (
          <div className="loading-list">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="skeleton-row" />
            ))}
          </div>
        ) : !searched ? (
          !recentSearches.length ? (
            <div className="search-empty">
              <SearchIcon size={64} />
              <h2>Search for your favorite music</h2>
              <p>Start typing to see song suggestions</p>
            </div>
          ) : null
        ) : activeTab === 'all' ? (
          songs.length === 0 && artists.length === 0 && albums.length === 0 && playlists.length === 0 ? (
            <p className="no-results">No results found for "{query}"</p>
          ) : (
            <div className="search-all-container" style={{ display: 'flex', flexDirection: 'column', gap: '36px', marginTop: '20px' }}>
              {/* Top Result + Songs Hero Grid */}
              {(topResult || songs.length > 0) && (
                <div className="search-hero-grid">
                  {/* Left Column: Top Result */}
                  {topResult ? (
                    <div className="search-hero-col">
                      <h2 style={{ fontSize: '1.4rem', fontWeight: 800, marginBottom: '14px', color: 'var(--text)' }}>
                        Top result
                      </h2>
                      <TopResultCard
                        topResult={topResult}
                        onOpen={() =>
                          saveOpenedResult(topResult.type, topResult.song || topResult.album || (topResult.item as Song | Album))
                        }
                      />
                    </div>
                  ) : null}

                  {/* Right Column: Top Songs */}
                  {songs.length > 0 && (
                    <div className="search-hero-col" style={{ display: 'flex', flexDirection: 'column' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
                        <h2 style={{ fontSize: '1.4rem', fontWeight: 800, margin: 0, color: 'var(--text)' }}>
                          Songs
                        </h2>
                        {songs.length > 4 && (
                          <button
                            type="button"
                            className="search-see-all-btn"
                            style={{
                              background: 'transparent',
                              border: 'none',
                              color: 'var(--text-muted)',
                              fontSize: '0.85rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                            onClick={() => setActiveTab('songs')}
                          >
                            See all ({songs.length})
                          </button>
                        )}
                      </div>
                      <div className="search-hero-songs" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {songs.slice(0, 4).map((song, i) => (
                          <SongRow
                            key={`${song.id}-${i}`}
                            song={song}
                            index={i}
                            queue={songs}
                            onPlay={(s) => playResult(s, songs)}
                            hideAddToQueue
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Albums Section */}
              {albums.length > 0 && (
                <section className="search-section">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
                    <h2 style={{ fontSize: '1.4rem', fontWeight: 800, margin: 0, color: 'var(--text)' }}>
                      Albums
                    </h2>
                    {albums.length > 6 && (
                      <button
                        type="button"
                        className="search-see-all-btn"
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--text-muted)',
                          fontSize: '0.85rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                        onClick={() => setActiveTab('albums')}
                      >
                        See all ({albums.length})
                      </button>
                    )}
                  </div>
                  <div className="album-grid">
                    {albums.slice(0, 6).map((album, i) => (
                      <AlbumCard key={album.id || `album-${i}`} album={album} index={i} onOpen={() => saveOpenedResult('album', album)} />
                    ))}
                  </div>
                </section>
              )}

              {/* Playlists Section */}
              {playlists.length > 0 && (
                <section className="search-section">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
                    <h2 style={{ fontSize: '1.4rem', fontWeight: 800, margin: 0, color: 'var(--text)' }}>
                      Playlists
                    </h2>
                    {playlists.length > 6 && (
                      <button
                        type="button"
                        className="search-see-all-btn"
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--text-muted)',
                          fontSize: '0.85rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                        onClick={() => setActiveTab('playlists')}
                      >
                        See all ({playlists.length})
                      </button>
                    )}
                  </div>
                  <div className="playlists-grid">
                    {playlists.slice(0, 6).map((playlist, i) => (
                      <PlaylistCard key={playlist.id || `playlist-${i}`} playlist={playlist} index={i} onOpen={() => saveOpenedResult('playlist', playlist)} />
                    ))}
                  </div>
                </section>
              )}

              {/* Related Songs Section */}
              {relatedSongs.length > 0 && (
                <section className="search-section related-songs-section">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
                    <Sparkles size={20} style={{ color: 'var(--accent)' }} />
                    <h2 style={{ fontSize: '1.4rem', fontWeight: 800, margin: 0, color: 'var(--text)' }}>
                      Related Songs
                    </h2>
                  </div>
                  <div className="song-list">
                    <div className="song-list-header">
                      <span>#</span>
                      <span>Title</span>
                      <span>Album</span>
                      <span>Duration</span>
                      <span />
                    </div>
                    {relatedSongs.slice(0, 8).map((song, i) => (
                      <SongRow
                        key={`${song.id}-${i}`}
                        song={song}
                        index={i}
                        queue={relatedSongs}
                        onPlay={(s) => playResult(s, relatedSongs)}
                        hideAddToQueue
                      />
                    ))}
                  </div>
                </section>
              )}
            </div>
          )
        ) : activeTab === 'songs' ? (
          songs.length ? (
            <div className="song-list">
              <div className="song-list-header">
                <span>#</span>
                <span>Title</span>
                <span>Album</span>
                <span>Duration</span>
                <span />
              </div>
              {songs.map((song, i) => (
                <SongRow
                  key={`${song.id}-${i}`}
                  song={song}
                  index={i}
                  queue={songs}
                  onPlay={(s) => playResult(s, songs)}
                  hideAddToQueue
                />
              ))}
            </div>
          ) : (
            <p className="no-results">No songs found for "{query}"</p>
          )
        ) : activeTab === 'artists' ? (
          artists.length ? (
            <div className="artists-grid">
              {artists.map((artist, i) => (
                <ArtistCard key={artist.id || `artist-tab-${i}`} artist={artist} index={i} onOpen={() => saveOpenedResult('artist', artist)} />
              ))}
            </div>
          ) : (
            <p className="no-results">No artists found for "{query}"</p>
          )
        ) : activeTab === 'albums' ? (
          albums.length ? (
            <div className="album-grid">
              {albums.map((album, i) => (
                <AlbumCard key={album.id || `album-tab-${i}`} album={album} index={i} onOpen={() => saveOpenedResult('album', album)} />
              ))}
            </div>
          ) : (
            <p className="no-results">No albums found for "{query}"</p>
          )
        ) : activeTab === 'playlists' ? (
          playlists.length ? (
            <div className="playlists-grid">
              {playlists.map((playlist, i) => (
                <PlaylistCard key={playlist.id || `playlist-tab-${i}`} playlist={playlist} index={i} onOpen={() => saveOpenedResult('playlist', playlist)} />
              ))}
            </div>
          ) : (
            <p className="no-results">No playlists found for "{query}"</p>
          )
        ) : null}
      </ErrorBoundary>

      {recentSearches.length > 0 && (
        <section
          className="recent-searches"
          style={searched ? { marginTop: '36px' } : undefined}
        >
          <div className="section-header">
            <h2>Recents</h2>
          </div>
          <div className="recent-search-list">
            {recentSearches.map((item, i) => {
              const isItemPlaying = Boolean(
                currentSong &&
                item.song &&
                (currentSong.id === item.song.id ||
                  (currentSong.name && item.song.name && currentSong.name.toLowerCase() === item.song.name.toLowerCase()))
              )

              return (
                <div
                  key={`${item.id}-${i}`}
                  className={`recent-search-item ${
                    (item.query || '').toLowerCase() === query.trim().toLowerCase() ? 'active' : ''
                  }`}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleRecentSearchClick(item)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      handleRecentSearchClick(item)
                    }
                  }}
                >
                  {item.imageUrl ? (
                    <ArtworkImage
                      src={item.imageUrl}
                      fallbackSrcs={item.song?.image ? getArtworkCandidates(item.song.image, '150x150').slice(1) : []}
                      alt={`${item.title || 'Music'} artwork`}
                      className="recent-search-thumb"
                      sizes="48px"
                    />
                  ) : (
                    <span className="recent-search-thumb fallback">
                      <SearchIcon size={20} />
                    </span>
                  )}
                  <div className="recent-search-copy">
                    <strong className={isItemPlaying ? 'playing' : ''}>
                      {item.title || item.query || 'Search'}
                    </strong>
                    <small>{item.subtitle || 'Search'}</small>
                  </div>
                  <div className="recent-search-actions">
                    {item.song && (
                      <button
                        type="button"
                        className="recent-search-action-btn add-btn"
                        title="Add to playlist"
                        aria-label={`Add ${item.title || 'song'} to playlist`}
                        onClick={(event) => handleAddToPlaylist(event, item.song)}
                      >
                        <PlusCircle size={22} strokeWidth={1.75} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="recent-search-action-btn remove-btn"
                      title="Remove from recents"
                      aria-label={`Remove ${item.title || 'item'} from recents`}
                      onClick={(event) => {
                        event.stopPropagation()
                        removeRecentSearchItem(item.id)
                      }}
                    >
                      <X size={20} strokeWidth={2} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {isAddToPlaylistModalOpen && (
        <AddToPlaylistModal
          isOpen={isAddToPlaylistModalOpen}
          onClose={() => {
            setIsAddToPlaylistModalOpen(false)
            setSelectedSongForPlaylist(null)
          }}
          song={selectedSongForPlaylist}
        />
      )}
    </div>
  )
}

