import { useMemo } from 'react'
import { motion } from 'framer-motion'
import { Heart, Play } from 'lucide-react'
import { useLibrary } from '../context/LibraryContext'
import { usePlayer } from '../context/PlayerContext'
import SongRow from '../components/SongRow'

export default function LikedSongs() {
  const { likedSongs, likedSongsLoading, likedSongsError, toggleLike } = useLibrary()
  const { playSong } = usePlayer()

  const uniqueLikedSongs = useMemo(() => {
    const seen = new Set<string>()
    return (likedSongs || []).filter((s) => {
      if (!s || !s.id) return false
      const key = String(s.id).trim()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [likedSongs])

  return (
    <div className="page liked-page">
      <motion.div
        className="playlist-hero gradient-red"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
      >
        <div className="playlist-hero-icon">
          <Heart size={48} fill="currentColor" />
        </div>
        <div>
          <p className="playlist-type">Playlist</p>
          <h1>Liked Songs</h1>
          <p className="playlist-meta">
            {uniqueLikedSongs.length} {uniqueLikedSongs.length === 1 ? 'song' : 'songs'}
          </p>
        </div>
      </motion.div>

      {likedSongsLoading ? (
        <div className="loading-list">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="skeleton-row" />
          ))}
        </div>
      ) : uniqueLikedSongs.length > 0 && (
        <motion.button
          className="play-all-btn large"
          onClick={() => playSong(uniqueLikedSongs[0], uniqueLikedSongs)}
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
        >
          <Play size={20} fill="currentColor" /> Play All
        </motion.button>
      )}

      {likedSongsError ? <p className="login-error">{likedSongsError}</p> : null}

      {!likedSongsLoading && uniqueLikedSongs.length === 0 ? (
        <div className="empty-state">
          <Heart size={64} />
          <h2>Songs you like will appear here</h2>
          <p>Tap the heart icon on any song to save it</p>
        </div>
      ) : !likedSongsLoading ? (
        <div className="song-list">
          <div className="song-list-header no-index">
            <span>Title</span>
            <span>Album</span>
            <span>Duration</span>
            <span />
          </div>
          {uniqueLikedSongs.map((song, i) => (
            <SongRow
              key={song.id}
              song={song}
              index={i}
              hideIndex
              queue={uniqueLikedSongs}
              compactDesktopActions
              showCompactQueue
              hideHeart
              removeTitle="Remove from liked songs"
              onRemove={() => void toggleLike(song)}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
