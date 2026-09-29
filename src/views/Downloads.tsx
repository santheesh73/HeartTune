import { useCallback, useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Download, Play } from 'lucide-react'
import { getAllDownloads } from '../utils/downloads'
import { usePlayer } from '../context/PlayerContext'
import { useLibrary } from '../context/LibraryContext'
import { useAuth } from '../hooks/useAuth'
import { getSongs } from '../api/saavn'
import { getDownloads } from '../services/downloadService'
import { getErrorMessage, isOffline, isOfflineError } from '../services/serviceUtils'
import { mapRecordToSong } from '../services/songRecord'
import type { DownloadMetadata, Song } from '../types'
import SongRow from '../components/SongRow'

interface DownloadListEntry {
  id: string
  song: Song
}

function mergeTrackedSong(record: DownloadMetadata, fullSong: Song | undefined) {
  const fallbackSong = mapRecordToSong(record)
  if (!fullSong) return fallbackSong

  return {
    ...fallbackSong,
    ...fullSong,
    album: fullSong.album?.name ? fullSong.album : fallbackSong.album,
    artists: fullSong.artists?.primary?.length ? fullSong.artists : fallbackSong.artists,
    image: fullSong.image?.length ? fullSong.image : fallbackSong.image,
    downloadUrl: fullSong.downloadUrl?.length ? fullSong.downloadUrl : fallbackSong.downloadUrl,
    duration: fullSong.duration || fallbackSong.duration,
  }
}

export default function Downloads() {
  const [entries, setEntries] = useState<DownloadListEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [localError, setLocalError] = useState<string | null>(null)
  const [cloudError, setCloudError] = useState<string | null>(null)
  const { playSong } = usePlayer()
  const { removeDownloaded, refreshDownloads, downloadCount, downloadMetadataError } = useLibrary()
  const { user } = useAuth()

  const loadDownloads = useCallback(async () => {
    setLoading(true)
    setLocalError(null)
    setCloudError(null)

    try {
      const localDownloads = await getAllDownloads()
      const nextEntries: DownloadListEntry[] = localDownloads.map((entry) => ({
        id: entry.id,
        song: entry.song,
      }))
      const seenIds = new Set(nextEntries.map((entry) => entry.id))
      setEntries(nextEntries)
      setLoading(false)

      if (user && !isOffline()) {
        try {
          const metadata = await getDownloads(user.id)
          const missingRecords = metadata.filter((record) => !seenIds.has(record.song_id))

          if (missingRecords.length > 0) {
            // Reconstruct songs immediately from stored metadata so offline/library downloads
            // are never blocked or lost if the remote catalog API is rate-limited or offline.
            const initialTrackedEntries: DownloadListEntry[] = missingRecords.map((record) => ({
              id: record.song_id,
              song: mapRecordToSong(record),
            }))

            nextEntries.push(...initialTrackedEntries)
            setEntries([...nextEntries])

            // Best-effort enrichment: try to fetch full catalog song objects to enrich images/details,
            // but NEVER let catalog API errors (e.g. 429 rate limit or offline) fail the view or hide downloads.
            if (!isOffline()) {
              try {
                const fullSongs = await getSongs(missingRecords.map((record) => record.song_id))
                if (fullSongs && fullSongs.length > 0) {
                  const fullSongsById = new Map(fullSongs.map((song) => [song.id, song]))
                  const enriched = nextEntries.map((entry) => {
                    const record = missingRecords.find((r) => r.song_id === entry.id)
                    if (!record) return entry
                    return {
                      id: entry.id,
                      song: mergeTrackedSong(record, fullSongsById.get(entry.id)),
                    }
                  })
                  setEntries(enriched)
                }
              } catch {
                // Silently ignore catalog enrichment failure: saved metadata is already fully playable
              }
            }
          }
        } catch (error) {
          if (!isOfflineError(error)) {
            setCloudError(getErrorMessage(error, 'Unable to load downloads from your account'))
          }
        }
      }

      await refreshDownloads()
    } catch (error) {
      setEntries([])
      setLocalError(getErrorMessage(error, 'Unable to open downloaded songs on this device'))
    } finally {
      setLoading(false)
    }
  }, [refreshDownloads, user])

  useEffect(() => {
    void loadDownloads()

    const handleConnectionChange = () => {
      void loadDownloads()
    }

    window.addEventListener('online', handleConnectionChange)
    window.addEventListener('offline', handleConnectionChange)
    return () => {
      window.removeEventListener('online', handleConnectionChange)
      window.removeEventListener('offline', handleConnectionChange)
    }
  }, [loadDownloads])

  const handleRemove = async (id: string) => {
    await removeDownloaded(id)
    setEntries((prev) => prev.filter((e) => e.id !== id))
  }

  const songs = entries.map((e) => e.song)
  const trackedCount = Math.max(downloadCount, entries.length)

  return (
    <div className="page downloads-page">
      <motion.div
        className="playlist-hero gradient-dark"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
      >
        <div className="playlist-hero-icon">
          <Download size={48} />
        </div>
        <div>
          <p className="playlist-type">Offline</p>
          <h1>Downloaded Songs</h1>
          <p className="playlist-meta">{trackedCount} songs tracked in your library</p>
        </div>
      </motion.div>

      {downloadMetadataError ? <p className="login-error">{downloadMetadataError}</p> : null}
      {localError ? <p className="login-error">{localError}</p> : null}
      {cloudError ? <p className="login-error">{cloudError}</p> : null}

      {entries.length > 0 && (
        <motion.button
          className="play-all-btn large"
          onClick={() => playSong(songs[0], songs)}
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
        >
          <Play size={20} fill="currentColor" /> Play All
        </motion.button>
      )}

      {loading ? (
        <div className="loading-list">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="skeleton-row" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <div className="empty-state">
          <Download size={64} />
          <h2>No downloads yet</h2>
          <p>Download songs to listen offline</p>
        </div>
      ) : (
        <div className="song-list">
          <div className="song-list-header">
            <span>#</span>
            <span>Title</span>
            <span>Album</span>
            <span>Duration</span>
            <span />
          </div>
          {entries.map((entry, i) => (
            <SongRow
              key={entry.id}
              song={entry.song}
              index={i}
              queue={songs}
              showMobileLike
              showMobileRemove
              compactDesktopActions
              showCompactQueue
              hideDesktopDownload
              removeTitle="Remove download"
              onRemove={() => handleRemove(entry.id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}
