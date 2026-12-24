import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Download, Play, Search, X, Smartphone, FolderDown, Trash2 } from 'lucide-react'
import { getAllDownloads, updateDownloadDuration } from '../utils/downloads'
import { usePlayer } from '../context/PlayerContext'
import { useLibrary } from '../context/LibraryContext'
import { useAuth } from '../hooks/useAuth'
import { getSongs } from '../api/saavn'
import { getDownloads, saveDownloadMetadata } from '../services/downloadService'
import { getErrorMessage, isOffline, isOfflineError } from '../services/serviceUtils'
import { mapRecordToSong } from '../services/songRecord'
import { getLocalDownloadRecords, removeLocalDownloadRecord, type LocalDownloadedSongRecord } from '../services/downloadManager'
import type { DownloadMetadata, Song } from '../types'
import SongRow from '../components/SongRow'
import SongArtwork from '../components/SongArtwork'
import { resizeArtworkUrl } from '../lib/utils/artwork'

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

function localRecordToSong(record: LocalDownloadedSongRecord, knownEntries?: DownloadListEntry[]): Song {
  const match = knownEntries?.find((e) => e.id === record.songId)?.song
  if (match) return match

  const images = record.imageUrl
    ? [
        { quality: '50x50', url: resizeArtworkUrl(record.imageUrl, '50x50') },
        { quality: '150x150', url: resizeArtworkUrl(record.imageUrl, '150x150') },
        { quality: '500x500', url: resizeArtworkUrl(record.imageUrl, '500x500') },
      ]
    : []

  return {
    id: record.songId,
    name: record.title,
    type: 'song',
    duration: record.duration || 0,
    year: '',
    artists: {
      primary: record.artist ? [{ id: '1', name: record.artist, role: 'singer' }] : [],
      all: record.artist ? [{ id: '1', name: record.artist, role: 'singer' }] : [],
    },
    album: {
      id: record.album || '',
      name: record.album || 'Downloaded Track',
      url: '',
    },
    image: images,
    downloadUrl: record.downloadUrl ? [{ quality: '320kbps', url: record.downloadUrl }] : [],
  }
}

export default function Downloads() {
  const [entries, setEntries] = useState<DownloadListEntry[]>([])
  const [localRecords, setLocalRecords] = useState<LocalDownloadedSongRecord[]>(() => getLocalDownloadRecords())
  const [destinationTab, setDestinationTab] = useState<'all' | 'app' | 'device'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(() => getLocalDownloadRecords().length === 0)
  const [localError, setLocalError] = useState<string | null>(null)
  const [cloudError, setCloudError] = useState<string | null>(null)
  const { playSong } = usePlayer()
  const { removeDownloaded, downloadMetadataError, isDownloaded, isDownloadedInsideApp, downloadInsideApp, downloadCount } = useLibrary()
  const { user } = useAuth()

  const isMountedRef = useRef(true)
  const entriesLengthRef = useRef(entries.length)

  useEffect(() => {
    entriesLengthRef.current = entries.length
  }, [entries.length])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const loadDownloads = useCallback(async (isInitial = false) => {
    if (isInitial && entriesLengthRef.current === 0 && getLocalDownloadRecords().length === 0) {
      setLoading(true)
    }
    setLocalError(null)
    setCloudError(null)

    try {
      const localDownloads = await getAllDownloads()
      if (!isMountedRef.current) return

      // Strictly deduplicate by id
      const seenIds = new Set<string>()
      const nextEntries: DownloadListEntry[] = []
      for (const entry of localDownloads) {
        if (!entry || !entry.id) continue
        const id = String(entry.id).trim()
        if (seenIds.has(id)) continue
        seenIds.add(id)
        nextEntries.push({
          id,
          song: {
            ...entry.song,
            duration: (Number(entry.song?.duration) > 0 ? Number(entry.song.duration) : Number(entry.duration)) || 0,
          },
        })
      }

      let currentEntries = nextEntries
      setEntries(nextEntries)
      const currentLocalRecords = getLocalDownloadRecords()
      setLocalRecords(currentLocalRecords)
      // Data is ready, dismiss skeleton loader immediately
      setLoading(false)

      if (user && !isOffline()) {
        try {
          const metadata = await getDownloads(user.id)
          if (!isMountedRef.current) return

          // Auto-sync any device records that are not yet in Supabase
          const cloudSongIds = new Set(metadata.map((r) => String(r.song_id).trim()))
          for (const rec of currentLocalRecords) {
            const rId = String(rec.songId).trim()
            if (!cloudSongIds.has(rId)) {
              cloudSongIds.add(rId)
              void saveDownloadMetadata(user.id, localRecordToSong(rec)).catch(() => {})
            }
          }

          const missingRecords: DownloadMetadata[] = []
          for (const record of metadata) {
            if (!record || !record.song_id) continue
            const rId = String(record.song_id).trim()
            if (seenIds.has(rId)) continue
            seenIds.add(rId)
            missingRecords.push(record)
          }

          if (missingRecords.length > 0) {
            // Reconstruct songs immediately from stored metadata so offline/library downloads
            // are never blocked or lost if the remote catalog API is rate-limited or offline.
            const initialTrackedEntries: DownloadListEntry[] = missingRecords.map((record) => ({
              id: String(record.song_id).trim(),
              song: mapRecordToSong(record),
            }))

            currentEntries = [...nextEntries, ...initialTrackedEntries]

            // Best-effort enrichment: try to fetch full catalog song objects to enrich images/details,
            // but NEVER let catalog API errors (e.g. 429 rate limit or offline) fail the view or hide downloads.
            if (!isOffline()) {
              try {
                const fullSongs = await getSongs(missingRecords.map((record) => record.song_id))
                if (!isMountedRef.current) return

                if (fullSongs && fullSongs.length > 0) {
                  const fullSongsById = new Map(fullSongs.map((song) => [song.id, song]))
                  currentEntries = currentEntries.map((entry) => {
                    const record = missingRecords.find((r) => r.song_id === entry.id)
                    if (!record) return entry
                    return {
                      id: entry.id,
                      song: mergeTrackedSong(record, fullSongsById.get(entry.id)),
                    }
                  })
                }
              } catch {
                // Silently ignore catalog enrichment failure: saved metadata is already fully playable
              }
            }
            setEntries(currentEntries)
          }
        } catch (error) {
          if (!isMountedRef.current) return
          if (!isOfflineError(error)) {
            setCloudError(getErrorMessage(error, 'Unable to load downloads from your account'))
          }
        }
      }

      // Proactively resolve and enrich any song whose duration is 0 or missing
      const zeroDurationIds = currentEntries
        .filter((e) => !e.song?.duration || Number(e.song.duration) <= 0)
        .map((e) => e.id)

      if (zeroDurationIds.length > 0 && !isOffline()) {
        try {
          const songsData = await getSongs(zeroDurationIds)
          if (songsData && songsData.length > 0 && isMountedRef.current) {
            const durMap = new Map<string, number>()
            for (const s of songsData) {
              const d = Number(s.duration) || 0
              if (d > 0) {
                durMap.set(s.id, d)
                void updateDownloadDuration(s.id, d)
              }
            }
            if (durMap.size > 0) {
              setEntries((prev) =>
                prev.map((entry) => {
                  const resolved = durMap.get(entry.id)
                  if (resolved && (!entry.song.duration || Number(entry.song.duration) <= 0)) {
                    return {
                      ...entry,
                      song: {
                        ...entry.song,
                        duration: resolved,
                      },
                    }
                  }
                  return entry
                })
              )
            }
          }
        } catch {
          // Silently ignore catalog duration enrichment error
        }
      }
    } catch (error) {
      if (!isMountedRef.current) return
      if (entries.length === 0) {
        setLocalError(getErrorMessage(error, 'Unable to open downloaded songs on this device'))
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false)
      }
    }
    // Intentionally omit entries.length to prevent infinite re-render loop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  useEffect(() => {
    let active = true

    void loadDownloads(true)

    const handleConnectionChange = () => {
      if (active) {
        void loadDownloads(false)
      }
    }

    window.addEventListener('online', handleConnectionChange)
    window.addEventListener('offline', handleConnectionChange)
    return () => {
      active = false
      window.removeEventListener('online', handleConnectionChange)
      window.removeEventListener('offline', handleConnectionChange)
    }
  }, [loadDownloads])

  // This page stays mounted, so it has to notice downloads started elsewhere.
  useEffect(() => {
    if (downloadCount !== entriesLengthRef.current) void loadDownloads()
  }, [downloadCount, loadDownloads])

  const handleRemove = async (id: string) => {
    await removeDownloaded(id)
    removeLocalDownloadRecord(id)
    setEntries((prev) => prev.filter((e) => e.id !== id))
    setLocalRecords(getLocalDownloadRecords())
  }

  const allEntries = useMemo(() => {
    const list: Array<DownloadListEntry & { isApp: boolean; isDevice: boolean; localRecord?: LocalDownloadedSongRecord }> = []
    const seen = new Set<string>()

    for (const entry of entries) {
      if (!entry.id) continue
      const id = String(entry.id).trim()
      if (seen.has(id)) continue
      seen.add(id)
      const matchingLocal = localRecords.find((r) => String(r.songId).trim() === id)
      list.push({
        id,
        song: entry.song,
        isApp: true,
        isDevice: Boolean(matchingLocal),
        localRecord: matchingLocal,
      })
    }

    for (const rec of localRecords) {
      if (!rec.songId) continue
      const id = String(rec.songId).trim()
      if (seen.has(id)) continue
      seen.add(id)
      list.push({
        id,
        song: localRecordToSong(rec, entries),
        isApp: false,
        isDevice: true,
        localRecord: rec,
      })
    }

    return list
  }, [entries, localRecords])

  const filteredAllEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return allEntries
    return allEntries.filter((item) => {
      const title = (item.song.name || '').toLowerCase()
      const artist = (item.song.artists?.primary?.map((a) => a.name).join(' ') || '').toLowerCase()
      const album = (item.song.album?.name || '').toLowerCase()
      const filename = (item.localRecord?.filename || '').toLowerCase()
      return title.includes(q) || artist.includes(q) || album.includes(q) || filename.includes(q)
    })
  }, [allEntries, searchQuery])

  const allSongs = useMemo(() => filteredAllEntries.map((e) => e.song), [filteredAllEntries])

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return entries
    return entries.filter((e) => {
      const title = (e.song.name || '').toLowerCase()
      const artist = (e.song.artists?.primary?.map((a) => a.name).join(' ') || '').toLowerCase()
      const album = (e.song.album?.name || '').toLowerCase()
      return title.includes(q) || artist.includes(q) || album.includes(q)
    })
  }, [entries, searchQuery])

  const filteredLocalRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return localRecords
    return localRecords.filter((r) => {
      const title = (r.title || '').toLowerCase()
      const artist = (r.artist || '').toLowerCase()
      const album = (r.album || '').toLowerCase()
      const filename = (r.filename || '').toLowerCase()
      return title.includes(q) || artist.includes(q) || album.includes(q) || filename.includes(q)
    })
  }, [localRecords, searchQuery])

  const songs = filteredEntries.map((e) => e.song)
  const trackedCount = allEntries.length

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
          <p className="playlist-meta">{trackedCount} {trackedCount === 1 ? 'song' : 'songs'} tracked in your library</p>
        </div>
      </motion.div>

      {downloadMetadataError ? <p className="login-error">{downloadMetadataError}</p> : null}
      {localError ? <p className="login-error">{localError}</p> : null}
      {cloudError ? <p className="login-error">{cloudError}</p> : null}

      {/* Destination Filter Tabs */}
      <div className="downloads-destination-tabs">
        <button
          type="button"
          onClick={() => setDestinationTab('all')}
          className={`downloads-tab-btn downloads-tab-all ${destinationTab === 'all' ? 'active' : ''}`}
        >
          <Download className="downloads-tab-icon" />
          <span>All Downloads</span>
          <span className="downloads-tab-badge">({allEntries.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setDestinationTab('app')}
          className={`downloads-tab-btn downloads-tab-app ${destinationTab === 'app' ? 'active' : ''}`}
        >
          <Smartphone className="downloads-tab-icon" />
          <span>Offline in Hearttune</span>
          <span className="downloads-tab-badge">({entries.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setDestinationTab('device')}
          className={`downloads-tab-btn downloads-tab-device ${destinationTab === 'device' ? 'active' : ''}`}
        >
          <FolderDown className="downloads-tab-icon" />
          <span>Saved to Device</span>
          <span className="downloads-tab-badge">({localRecords.length})</span>
        </button>
      </div>

      {(destinationTab === 'all' ? allEntries.length > 0 : destinationTab === 'app' ? entries.length > 0 : localRecords.length > 0) && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', margin: '16px 0' }}>
          {destinationTab === 'all' && allSongs.length > 0 && (
            <motion.button
              className="play-all-btn large"
              onClick={() => playSong(allSongs[0], allSongs)}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
            >
              <Play size={20} fill="currentColor" /> Play All
            </motion.button>
          )}

          {destinationTab === 'app' && songs.length > 0 && (
            <motion.button
              className="play-all-btn large"
              onClick={() => playSong(songs[0], songs)}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
            >
              <Play size={20} fill="currentColor" /> Play All
            </motion.button>
          )}

          {destinationTab === 'device' && filteredLocalRecords.length > 0 && (
            <motion.button
              className="play-all-btn large"
              onClick={() => {
                const localSongs = filteredLocalRecords.map((r) => localRecordToSong(r, entries))
                if (localSongs.length > 0) {
                  playSong(localSongs[0], localSongs)
                }
              }}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
            >
              <Play size={20} fill="currentColor" /> Play All
            </motion.button>
          )}

          <div
            className="downloads-filter-bar"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 14px',
              background: 'rgba(255, 255, 255, 0.08)',
              borderRadius: '24px',
              minWidth: '220px',
              maxWidth: '360px',
              flex: '1 1 auto',
            }}
          >
            <Search size={16} opacity={0.6} />
            <input
              type="text"
              placeholder="Search downloaded songs..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Filter downloaded songs"
              style={{
                background: 'transparent',
                border: 'none',
                outline: 'none',
                color: '#fff',
                fontSize: '14px',
                width: '100%',
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear filter"
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'rgba(255, 255, 255, 0.6)',
                  cursor: 'pointer',
                  padding: 0,
                  display: 'flex',
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      {loading && allEntries.length === 0 ? (
        <div className="loading-list">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="skeleton-row" />
          ))}
        </div>
      ) : destinationTab === 'all' ? (
        allEntries.length === 0 ? (
          <div className="empty-state">
            <Download size={64} />
            <h2>No downloads yet</h2>
            <p>Download songs to listen offline without internet.</p>
          </div>
        ) : filteredAllEntries.length === 0 ? (
          <div className="empty-state" style={{ padding: '48px 0' }}>
            <Search size={48} opacity={0.4} />
            <h2>No matching downloads</h2>
            <p>No offline songs found matching &quot;{searchQuery}&quot;</p>
          </div>
        ) : (
          <div className="song-list">
            <div className="song-list-header no-index">
              <span>Title</span>
              <span>Album</span>
              <span>Duration</span>
              <span />
            </div>
            {filteredAllEntries.map((item, i) => {
              const isSavedInApp = item.isApp || (isDownloadedInsideApp ? isDownloadedInsideApp(item.id) : isDownloaded(item.id))
              return (
                <SongRow
                  key={item.id}
                  song={item.song}
                  index={i}
                  hideIndex
                  queue={allSongs}
                  compactDesktopActions
                  showCompactQueue
                  hideDesktopDownload={isSavedInApp}
                  showMobileDownload={!isSavedInApp}
                  removeTitle="Remove download"
                  onRemove={() => handleRemove(item.id)}
                  onDownloadComplete={() => {
                    void loadDownloads(false)
                  }}
                />
              )
            })}
          </div>
        )
      ) : destinationTab === 'app' ? (
        entries.length === 0 ? (
          <div className="empty-state">
            <Download size={64} />
            <h2>No downloads in HeartTune yet</h2>
            <p>
              {localRecords.length > 0
                ? `You have ${localRecords.length} ${localRecords.length === 1 ? 'song' : 'songs'} saved to your device.`
                : 'Download songs to listen offline without internet.'}
            </p>
            {localRecords.length > 0 && (
              <div style={{ marginTop: '16px' }}>
                <button
                  type="button"
                  className="play-all-btn"
                  onClick={() => setDestinationTab('device')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 20px', fontSize: '0.9rem', cursor: 'pointer' }}
                >
                  <FolderDown size={18} /> View Saved on Device ({localRecords.length})
                </button>
              </div>
            )}
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="empty-state" style={{ padding: '48px 0' }}>
            <Search size={48} opacity={0.4} />
            <h2>No matching downloads</h2>
            <p>No offline songs found matching &quot;{searchQuery}&quot;</p>
          </div>
        ) : (
          <div className="song-list">
            <div className="song-list-header no-index">
              <span>Title</span>
              <span>Album</span>
              <span>Duration</span>
              <span />
            </div>
            {filteredEntries.map((entry, i) => {
              const isSavedInApp = isDownloadedInsideApp ? isDownloadedInsideApp(entry.id) : isDownloaded(entry.id)
              return (
                <SongRow
                  key={entry.id}
                  song={entry.song}
                  index={i}
                  hideIndex
                  queue={songs}
                  compactDesktopActions
                  showCompactQueue
                  hideDesktopDownload={isSavedInApp}
                  showMobileDownload={!isSavedInApp}
                  removeTitle="Remove download"
                  onRemove={() => handleRemove(entry.id)}
                  onDownloadComplete={() => {
                    void loadDownloads(false)
                  }}
                />
              )
            })}
          </div>
        )
      ) : (
        /* Device Downloads View */
        localRecords.length === 0 ? (
          <div className="empty-state">
            <FolderDown size={64} style={{ opacity: 0.35 }} />
            <h2>No local files saved to device</h2>
            <p>Select &quot;Download locally&quot; on any song to save the audio file to your device storage</p>
          </div>
        ) : filteredLocalRecords.length === 0 ? (
          <div className="empty-state" style={{ padding: '48px 0' }}>
            <Search size={48} opacity={0.4} />
            <h2>No matching device files</h2>
            <p>No files found matching &quot;{searchQuery}&quot;</p>
          </div>
        ) : (
          <div className="song-list">
            <div className="song-list-header no-index">
              <span>Title / Filename</span>
              <span>Album</span>
              <span>Size</span>
              <span />
            </div>
            {filteredLocalRecords.map((record) => {
              const songObj = localRecordToSong(record, entries)
              const isSavedInApp = isDownloadedInsideApp ? isDownloadedInsideApp(record.songId) : isDownloaded(record.songId)
              return (
                <div
                  key={record.songId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: '12px 14px',
                    borderRadius: '12px',
                    background: 'rgba(255, 255, 255, 0.03)',
                    marginBottom: '8px',
                    gap: '14px',
                  }}
                >
                  {/* Play Button */}
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => playSong(songObj, filteredLocalRecords.map((r) => localRecordToSong(r, entries)))}
                    title={`Play ${record.title}`}
                    aria-label={`Play ${record.title}`}
                    style={{
                      color: 'var(--color-primary, #ff0055)',
                      background: 'rgba(255, 255, 255, 0.08)',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '8px',
                      borderRadius: '50%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Play size={16} fill="currentColor" />
                  </button>

                  {/* Artwork thumbnail */}
                  <div style={{ width: 44, height: 44, borderRadius: 8, overflow: 'hidden', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(255, 255, 255, 0.05)' }}>
                    <SongArtwork images={songObj.image} alt={record.title} size="150x150" songId={record.songId} />
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ margin: '0 0 2px', fontWeight: 600, fontSize: '0.92rem', color: '#fff' }}>
                      {record.title}
                    </p>
                    <p style={{ margin: 0, fontSize: '0.78rem', color: 'rgba(255, 255, 255, 0.5)' }}>
                      {record.artist} • <span style={{ opacity: 0.8 }}>{record.filename}</span>
                    </p>
                  </div>
                  <div style={{ color: 'rgba(255, 255, 255, 0.5)', fontSize: '0.82rem', flexShrink: 0 }}>
                    {(record.fileSize / (1024 * 1024)).toFixed(1)} MB
                  </div>

                  {/* Make available inside HeartTune if not already */}
                  {!isSavedInApp ? (
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={async () => {
                        try {
                          await downloadInsideApp(songObj)
                          await loadDownloads(false)
                        } catch (err) {
                          console.error('Failed to save to app offline storage', err)
                        }
                      }}
                      title="Make available offline inside HeartTune"
                      aria-label="Save for offline listening in HeartTune"
                      style={{
                        color: 'rgba(255, 255, 255, 0.7)',
                        background: 'rgba(255, 255, 255, 0.08)',
                        border: 'none',
                        cursor: 'pointer',
                        padding: '6px 12px',
                        borderRadius: '16px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '0.78rem',
                        fontWeight: 500,
                        flexShrink: 0,
                      }}
                    >
                      <Download size={14} />
                      <span className="hidden sm:inline">Offline in HeartTune</span>
                    </button>
                  ) : (
                    <span
                      style={{
                        color: '#4ade80',
                        fontSize: '0.78rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '4px 8px',
                        background: 'rgba(74, 222, 128, 0.1)',
                        borderRadius: '12px',
                        flexShrink: 0,
                      }}
                    >
                      ✓ Offline
                    </span>
                  )}

                  {/* Remove Local Download */}
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      removeLocalDownloadRecord(record.songId)
                      setLocalRecords(getLocalDownloadRecords())
                    }}
                    title="Remove device file record"
                    aria-label={`Remove ${record.title} from device list`}
                    style={{
                      color: 'rgba(255, 255, 255, 0.45)',
                      background: 'transparent',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '6px',
                      borderRadius: '50%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      transition: 'color 0.15s, background-color 0.15s',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.color = '#f87171'
                      e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.1)'
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.color = 'rgba(255, 255, 255, 0.45)'
                      e.currentTarget.style.backgroundColor = 'transparent'
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )
            })}
          </div>
        )
      )}
    </div>
  )
}
