import { useEffect, useState, useCallback } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { getCuratedPlaylist, getGenericSections } from '../services/recommendationService'
import { getPlaylist } from '../api/saavn'
import { useLanguage } from '../context/LanguageContext'
import { motion } from 'framer-motion'
import { ArrowLeft, ListMusic, Play, Trash2, Edit2, Shuffle, FolderPlus, Download, Loader2, Check } from 'lucide-react'
import SongRow from '../components/SongRow'
import ShareButton from '../components/ShareButton'
import { useAuth } from '../hooks/useAuth'
import { usePlaylists } from '../hooks/usePlaylists'
import { usePlayer } from '../context/PlayerContext'
import { useLibrary } from '../context/LibraryContext'
import type { UserPlaylist } from '../types'
import { formatDuration } from '../utils/format'
import PlaylistModal from '../components/PlaylistModal'
import ConfirmationDialog from '../components/ConfirmationDialog'
import AddToPlaylistModal from '../components/AddToPlaylistModal'
import ArtworkImage from '../components/ArtworkImage'
import { getArtworkCandidates } from '../lib/utils/artwork'
import { deduplicateSongList } from '../lib/utils/queueDeduplication'

const playlistDetailCache = new Map<string, UserPlaylist>()

export default function PlaylistDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { user, isAuthenticated } = useAuth()
  const { language } = useLanguage()
  const { playSong, shuffle, toggleShuffle } = usePlayer()
  const { loadPlaylist, removeSongFromPlaylist, deletePlaylist } = usePlaylists()
  const { downloadInsideApp, isDownloadedInsideApp } = useLibrary()

  const cacheKey = `${user?.id}:${id}:${language}`
  const initialCached = playlistDetailCache.get(cacheKey) || null
  const [playlist, setPlaylist] = useState<UserPlaylist | null>(initialCached)
  const [loading, setLoading] = useState(!initialCached)
  const [error, setError] = useState<string | null>(null)
  const [isEditModalOpen, setIsEditModalOpen] = useState(false)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const [isAddToPlaylistModalOpen, setIsAddToPlaylistModalOpen] = useState(false)
  const [isDownloadingPlaylist, setIsDownloadingPlaylist] = useState(false)
  const [playlistDownloadProgress, setPlaylistDownloadProgress] = useState<{ current: number; total: number } | null>(null)

  const setAndCachePlaylist = useCallback((data: UserPlaylist | null) => {
    setPlaylist(data)
    if (data && cacheKey) {
      playlistDetailCache.set(cacheKey, data)
    }
  }, [cacheKey])

  useEffect(() => {
    let active = true

    const load = async () => {
      const cached = playlistDetailCache.get(cacheKey)
      if (cached) {
        setPlaylist(cached)
        setLoading(false)
      } else {
        setLoading(true)
      }
      setError(null)

      try {
        // 1. Curated playlists (e.g. curated-trending, curated-playlist_hits, etc.)
        if (id.startsWith('curated-')) {
          const curated = await getCuratedPlaylist(id, language)
          if (!active) return
          if (curated && curated.songs && curated.songs.length > 0) {
            const uniqueSongs = deduplicateSongList(curated.songs, { allowUserAddedDuplicates: false }).queue
            setAndCachePlaylist({
              ...curated,
              songs: uniqueSongs,
              songCount: uniqueSongs.length,
            })
            setError(null)
            setLoading(false)
            return
          }

          // Fallback to generic sections
          const sections = await getGenericSections(language)
          if (!active) return
          const section = sections.find((s) => s.id === id.replace('curated-', ''))
          if (section && section.items.length > 0) {
            const uniqueItems = deduplicateSongList(section.items, { allowUserAddedDuplicates: false }).queue
            setAndCachePlaylist({
              id: section.id,
              name: section.title.replace(/[\u{1F300}-\u{1F9FF}]/gu, '').trim(),
              description: 'Curated by HeartTune',
              is_public: true,
              user_id: 'system',
              created_at: new Date().toISOString(),
              songCount: uniqueItems.length,
              songs: uniqueItems,
              cover_image:
                uniqueItems[0]?.image.find((img) => img.quality === '500x500')?.url ||
                uniqueItems[0]?.image[0]?.url,
            })
            setError(null)
          } else {
            setError('Playlist not found')
          }
          setLoading(false)
          return
        }

        // 2. User playlist from Supabase / offline cache
        const userData = await loadPlaylist(id)
        if (!active) return
        if (userData && userData.name) {
          const uniqueSongs = deduplicateSongList(userData.songs || [], { allowUserAddedDuplicates: true }).queue
          setAndCachePlaylist({
            ...userData,
            songs: uniqueSongs,
            songCount: uniqueSongs.length,
          })
          setError(null)
          setLoading(false)
          return
        }

        // 3. Catalog / JioSaavn playlist (e.g. from search, recommendations, or URL)
        try {
          const saavnPl = await getPlaylist(id, 50)
          if (!active) return
          if (saavnPl && saavnPl.songs && saavnPl.songs.length > 0) {
            const uniqueSongs = deduplicateSongList(saavnPl.songs, { allowUserAddedDuplicates: false }).queue
            const coverImg =
              saavnPl.image?.find((img) => img.quality === '500x500')?.url ||
              saavnPl.image?.[saavnPl.image.length - 1]?.url ||
              saavnPl.image?.[0]?.url ||
              ''

            setAndCachePlaylist({
              id: saavnPl.id,
              name: saavnPl.name,
              description: saavnPl.description || 'Curated Playlist on HeartTune',
              is_public: true,
              user_id: 'saavn',
              created_at: new Date().toISOString(),
              songCount: uniqueSongs.length,
              songs: uniqueSongs,
              cover_image: coverImg,
            })
            setError(null)
            setLoading(false)
            return
          }
        } catch {
          // Fall through to curated check below
        }

        // 4. Try curated match by section ID without curated- prefix
        const curatedDirect = await getCuratedPlaylist(id, language)
        if (!active) return
        if (curatedDirect && curatedDirect.songs && curatedDirect.songs.length > 0) {
          const uniqueSongs = deduplicateSongList(curatedDirect.songs, { allowUserAddedDuplicates: false }).queue
          setPlaylist({
            ...curatedDirect,
            songs: uniqueSongs,
            songCount: uniqueSongs.length,
          })
          setError(null)
        } else {
          setError('Playlist not found')
        }
      } catch {
        if (!active) return
        setError('Unable to load playlist')
      } finally {
        if (active) setLoading(false)
      }
    }

    void load()

    return () => {
      active = false
    }
  }, [id, loadPlaylist, language, cacheKey, setAndCachePlaylist])

  if (!isAuthenticated) return <Navigate to="/login" replace />

  const songs = playlist?.songs || []
  const totalDuration = songs.reduce((acc, song) => acc + (Number(song.duration) || 0), 0)

  const handleRemoveSong = async (songId: string) => {
    if (!playlist) return
    const result = await removeSongFromPlaylist(playlist.id, songId)
    if (!result.error) {
      setPlaylist((prev) =>
        prev
          ? {
              ...prev,
              songs: (prev.songs || []).filter((song) => song.id !== songId),
              songCount: Math.max((prev.songCount || prev.songs?.length || 1) - 1, 0),
            }
          : prev
      )
    }
  }

  const confirmDeletePlaylist = async () => {
    if (!playlist) return
    const result = await deletePlaylist(playlist.id)
    if (!result.error) {
      navigate('/library')
    }
  }

  const handleShufflePlaylist = () => {
    if (songs.length === 0) return
    const shuffled = [...songs].sort(() => Math.random() - 0.5)
    playSong(shuffled[0], shuffled)
    if (!shuffle) toggleShuffle()
  }

  const estimatedStorageMb = Math.round(
    songs.reduce((acc, s) => acc + (s.duration ? s.duration * 0.038 : 7.5), 0)
  )
  const isAllDownloaded = songs.length > 0 && songs.every((s) => isDownloadedInsideApp(s.id))

  const handleDownloadPlaylist = async () => {
    if (isDownloadingPlaylist || !songs.length) return
    setIsDownloadingPlaylist(true)
    try {
      const toDownload = songs.filter((s) => !isDownloadedInsideApp(s.id))
      for (let i = 0; i < toDownload.length; i++) {
        setPlaylistDownloadProgress({ current: i + 1, total: toDownload.length })
        await downloadInsideApp(toDownload[i])
      }
    } catch (err) {
      console.error('Playlist download failed:', err)
    } finally {
      setIsDownloadingPlaylist(false)
      setPlaylistDownloadProgress(null)
    }
  }

  if (loading) {
    return (
      <div className="page">
        <div className="skeleton-hero" />
        <div className="loading-list">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="skeleton-row" />
          ))}
        </div>
      </div>
    )
  }

  if (!playlist) {
    return (
      <div className="page">
        <div className="empty-state">
          <ListMusic size={64} />
          <h2>{error || 'Playlist not found'}</h2>
          <Link to="/library" className="play-all-btn">Back to Library</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="page pb-24">
      <Link to="/library" className="back-link" aria-label="Back to Library">
        <ArrowLeft size={18} />
        <span>Back to Library</span>
      </Link>

      <motion.div
        className="premium-hero"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
      >
        {playlist.cover_image && (
          <div 
            className="premium-hero-bg" 
            style={{ backgroundImage: `url(${playlist.cover_image})` }} 
          />
        )}
        <div className="premium-hero-overlay" />
        
        <div className="premium-hero-content">
          <div className="premium-hero-image-wrapper flex-shrink-0 bg-white/5 border border-white/10 overflow-hidden" style={{ boxShadow: '0 8px 32px rgba(0,0,0,0.5)' }}>
            {playlist.cover_image ? (
              <ArtworkImage
                src={playlist.cover_image}
                fallbackSrcs={
                  playlist.songs?.length
                    ? playlist.songs.slice(0, 4).flatMap((s) => (s.image ? getArtworkCandidates(s.image, '500x500') : []))
                    : []
                }
                alt={playlist.name}
                className="w-full h-full object-cover"
                priority
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-white/10 to-transparent">
                <ListMusic size={44} className="text-white/20 drop-shadow-md" />
              </div>
            )}
          </div>
          
          <div className="premium-hero-info">
            <span className="premium-hero-type uppercase tracking-widest text-xs font-bold text-white/70 mb-2 block">
              {playlist.is_public ? 'Public Playlist' : 'Private Playlist'}
            </span>
            <h1 className="premium-hero-title line-clamp-2">{playlist.name}</h1>
            <p className="premium-hero-meta mt-2 text-white/80">
              {playlist.description && <span className="block mb-2 text-white/90 font-medium">{playlist.description}</span>}
              <span>
                {songs.length} songs
                {totalDuration > 0 && ` • ${formatDuration(totalDuration)}`}
              </span>
            </p>
          </div>
        </div>
      </motion.div>

      <div className="playlist-toolbar flex items-center gap-4">
        {songs.length > 0 ? (
          <>
            <motion.button
              className="play-all-btn large flex items-center justify-center gap-2"
              onClick={() => playSong(songs[0], songs)}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              aria-label="Play all songs"
              title="Play"
            >
              <Play size={20} fill="currentColor" />
              <span className="playlist-btn-text">Play</span>
            </motion.button>
            <motion.button
              className="play-all-btn large flex items-center justify-center gap-2 !bg-white/10 !text-white hover:!bg-white/20"
              onClick={handleShufflePlaylist}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              aria-label="Shuffle playlist"
              title="Shuffle Playlist"
            >
              <Shuffle size={20} />
              <span className="playlist-btn-text">Shuffle</span>
            </motion.button>
            {playlist.is_public && (
              <ShareButton title={playlist.name} className="w-11 h-11 !p-0" />
            )}
            {playlist.user_id !== user?.id && songs.length > 0 && (
              <motion.button
                className="play-all-btn large flex items-center justify-center gap-2 !bg-white/10 !text-white hover:!bg-white/20"
                onClick={() => setIsAddToPlaylistModalOpen(true)}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                aria-label="Save songs to my playlists"
                title="Save to Playlist"
              >
                <FolderPlus size={18} />
                <span className="playlist-btn-text">Save to Playlist</span>
              </motion.button>
            )}
            <motion.button
              className="play-all-btn large flex items-center justify-center gap-2 !bg-white/10 !text-white hover:!bg-white/20"
              onClick={handleDownloadPlaylist}
              disabled={isDownloadingPlaylist}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              title={`Download playlist (${songs.length} songs • Est. ~${estimatedStorageMb} MB)`}
              aria-label="Download playlist"
            >
              {isDownloadingPlaylist ? (
                <>
                  <Loader2 size={18} className="spin" />
                  <span className="playlist-btn-text">
                    {playlistDownloadProgress
                      ? `${playlistDownloadProgress.current}/${playlistDownloadProgress.total}`
                      : 'Downloading...'}
                  </span>
                </>
              ) : isAllDownloaded ? (
                <>
                  <Check size={18} className="text-emerald-400" />
                  <span className="playlist-btn-text text-emerald-400">Downloaded</span>
                </>
              ) : (
                <>
                  <Download size={18} />
                  <span className="playlist-btn-text">
                    Download (~{estimatedStorageMb} MB)
                  </span>
                </>
              )}
            </motion.button>
          </>
        ) : null}

        <div className="flex-1" />

        {playlist.user_id === user?.id && (
          <div className="playlist-owner-actions flex items-center gap-2">
            <button
              type="button"
              className="icon-btn border border-white/10 hover:bg-white/10 p-2 rounded-full transition flex items-center justify-center"
              onClick={() => setIsEditModalOpen(true)}
              title="Edit Playlist"
              aria-label="Edit Playlist"
            >
              <Edit2 size={18} />
            </button>

            <button
              type="button"
              className="icon-btn text-red-400 border border-red-500/20 hover:bg-red-500/10 p-2 rounded-full transition flex items-center justify-center"
              onClick={() => setIsDeleteDialogOpen(true)}
              title="Delete Playlist"
              aria-label="Delete Playlist"
            >
              <Trash2 size={18} />
            </button>
          </div>
        )}
      </div>

      {songs.length === 0 ? (
        <div className="empty-state">
          <ListMusic size={56} />
          <h2>This playlist is empty</h2>
          <p>Add songs from search results or liked songs using the playlist action.</p>
        </div>
      ) : (
        <div className="song-list">
          <div className="song-list-header no-index">
            <span>Title</span>
            <span>Album</span>
            <span>Duration</span>
            <span />
          </div>
          {songs.map((song, index) => (
            <SongRow
              key={`${playlist.id}-${song.id}-${index}`}
              song={song}
              index={index}
              hideIndex
              queue={songs}
              showMobileRemove={playlist.user_id === user?.id}
              removeTitle="Remove from playlist"
              onRemove={playlist.user_id === user?.id ? () => void handleRemoveSong(song.id) : undefined}
            />
          ))}
        </div>
      )}

      {playlist.user_id === user?.id && (
        <>
          <PlaylistModal
            isOpen={isEditModalOpen}
            onClose={() => {
              setIsEditModalOpen(false)
              void loadPlaylist(id).then(data => {
                if (data) setPlaylist(data)
              })
            }}
            playlist={playlist}
          />

          <ConfirmationDialog
            isOpen={isDeleteDialogOpen}
            title="Delete Playlist"
            message={`Are you sure you want to delete "${playlist.name}"? This action cannot be undone.`}
            confirmText="Delete"
            isDestructive={true}
            onConfirm={() => {
              void confirmDeletePlaylist()
              setIsDeleteDialogOpen(false)
            }}
            onCancel={() => setIsDeleteDialogOpen(false)}
          />
        </>
      )}

      <AddToPlaylistModal
        isOpen={isAddToPlaylistModalOpen}
        onClose={() => setIsAddToPlaylistModalOpen(false)}
        songs={songs}
      />
    </div>
  )
}
