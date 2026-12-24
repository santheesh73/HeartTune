import { useState, useEffect, useRef } from 'react'
import { useLocation, useNavigate, Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  Share2,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Loader2,
  Music,
  ArrowRight,
  Sparkles,
  HelpCircle,
  RotateCcw,
  ListMusic,
} from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import { useLibrary } from '../context/LibraryContext'
import { createPlaylist, addSongsToPlaylist } from '../services/playlistService'
import { detectPlaylistProvider, extractUrlFromText } from '../services/import/providerDetector'
import { matchTracksBatch } from '../services/import/trackMatcher'
import type { ExternalPlaylist, MatchedTrackItem } from '../types/import'
import type { Song } from '../types'
import ArtworkImage from '../components/ArtworkImage'

type ImportStep = 'input' | 'fetching' | 'matching' | 'preview' | 'importing' | 'success' | 'error'

export default function ImportPlaylist() {
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { refreshPlaylists } = useLibrary()

  const [step, setStep] = useState<ImportStep>('input')
  const [inputUrl, setInputUrl] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  // External playlist & matching data
  const [externalPlaylist, setExternalPlaylist] = useState<ExternalPlaylist | null>(null)
  const [matchedTracks, setMatchedTracks] = useState<MatchedTrackItem[]>([])
  const [matchProgress, setMatchProgress] = useState({ current: 0, total: 0 })

  // Custom user playlist settings
  const [playlistTitle, setPlaylistTitle] = useState('')
  const [activeTab, setActiveTab] = useState<'matched' | 'ambiguous' | 'unavailable'>('matched')

  // Result state
  const [createdPlaylistId, setCreatedPlaylistId] = useState<string | null>(null)
  const [finalImportedCount, setFinalImportedCount] = useState(0)

  // Idempotency token to guard against double click
  const isSubmittingRef = useRef(false)
  const autoImportTriggeredRef = useRef(false)

  const handleStartImport = async (urlToFetch: string) => {
    const trimmed = urlToFetch.trim()
    if (!trimmed) {
      setErrorMessage('Please enter a Spotify or YouTube playlist link.')
      setStep('input')
      return
    }

    const detected = detectPlaylistProvider(trimmed)
    if (!detected) {
      setErrorMessage('Unsupported link. Please provide a Spotify or YouTube/YouTube Music playlist URL.')
      setStep('input')
      return
    }

    setStep('fetching')
    setErrorMessage(null)

    try {
      // 1. Fetch external playlist metadata
      const res = await fetch('/api/import/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: detected.cleanUrl }),
      })

      const data = await res.json()
      if (!res.ok || !data.success || !data.playlist) {
        throw new Error(data.error || 'Failed to access playlist.')
      }

      const playlist: ExternalPlaylist = data.playlist
      setExternalPlaylist(playlist)
      setPlaylistTitle(playlist.name)

      if (!playlist.tracks || playlist.tracks.length === 0) {
        throw new Error('This playlist does not contain any tracks to import.')
      }

      // 2. Batch match tracks against HeartTune catalog
      setStep('matching')
      setMatchProgress({ current: 0, total: playlist.tracks.length })

      const results = await matchTracksBatch(playlist.tracks, (current, total) => {
        setMatchProgress({ current, total })
      })

      setMatchedTracks(results)
      setStep('preview')
      const matchedLen = results.filter((t) => t.status === 'MATCHED').length
      const ambigLen = results.filter((t) => t.status === 'AMBIGUOUS').length
      if (matchedLen === 0 && ambigLen > 0) {
        setActiveTab('ambiguous')
      } else {
        setActiveTab('matched')
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'An unexpected error occurred.'
      setErrorMessage(message)
      setStep('error')
    }
  }

  // Restore any pending import state after returning from login
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('hearttune_pending_import')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed && Array.isArray(parsed.matchedTracks) && parsed.matchedTracks.length > 0) {
          setExternalPlaylist(parsed.externalPlaylist || null)
          setPlaylistTitle(parsed.playlistTitle || '')
          setMatchedTracks(parsed.matchedTracks)
          setStep('preview')
          const matchedLen = parsed.matchedTracks.filter((t: MatchedTrackItem) => t.status === 'MATCHED').length
          const ambigLen = parsed.matchedTracks.filter((t: MatchedTrackItem) => t.status === 'AMBIGUOUS').length
          if (matchedLen === 0 && ambigLen > 0) {
            setActiveTab('ambiguous')
          } else {
            setActiveTab('matched')
          }
          sessionStorage.removeItem('hearttune_pending_import')
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, [])

  // Inspect incoming query parameters (from Android Share Sheet or query params)
  useEffect(() => {
    if (autoImportTriggeredRef.current) return

    const params = new URLSearchParams(location.search)
    const rawUrl = params.get('url') || params.get('text') || params.get('title') || ''

    if (rawUrl) {
      const extracted = extractUrlFromText(rawUrl) || rawUrl
      setInputUrl(extracted)
      autoImportTriggeredRef.current = true
      void handleStartImport(extracted)
    }
  }, [location.search])

  // Handle resolving an ambiguous candidate selection
  const handleSelectAmbiguousCandidate = (trackIndex: number, candidate: Song) => {
    setMatchedTracks((prev) => {
      const updated = [...prev]
      updated[trackIndex] = {
        ...updated[trackIndex],
        status: 'MATCHED',
        selectedSong: candidate,
      }
      return updated
    })
  }

  // Accept all top guesses for ambiguous tracks with one tap
  const handleAcceptAllAmbiguous = () => {
    setMatchedTracks((prev) =>
      prev.map((item) => {
        if (item.status === 'AMBIGUOUS' && item.selectedSong) {
          return { ...item, status: 'MATCHED' }
        }
        return item
      })
    )
  }

  // Handle skipping an ambiguous track
  const handleSkipTrack = (trackIndex: number) => {
    setMatchedTracks((prev) => {
      const updated = [...prev]
      updated[trackIndex] = {
        ...updated[trackIndex],
        status: 'NOT_FOUND',
        selectedSong: undefined,
        reason: 'Skipped by user',
      }
      return updated
    })
  }

  // Confirm and create the native HeartTune playlist
  const handleCreatePlaylist = async () => {
    if (!user) {
      try {
        sessionStorage.setItem(
          'hearttune_pending_import',
          JSON.stringify({
            externalPlaylist,
            playlistTitle,
            matchedTracks,
          })
        )
      } catch {
        // Ignore session storage errors
      }
      navigate('/login', { state: { from: location.pathname + location.search } })
      return
    }

    if (isSubmittingRef.current) return
    isSubmittingRef.current = true
    setStep('importing')
    setErrorMessage(null)

    try {
      // 1. Gather all songs to import in authoritative order (both MATCHED and AMBIGUOUS with a selected song)
      const songsToImport: Song[] = []
      for (const item of matchedTracks) {
        if ((item.status === 'MATCHED' || item.status === 'AMBIGUOUS') && item.selectedSong) {
          songsToImport.push(item.selectedSong)
        }
      }

      if (songsToImport.length === 0) {
        throw new Error('No matched songs are available to import.')
      }

      // 2. Create the native HeartTune playlist
      const newPlaylist = await createPlaylist(user.id, {
        name: playlistTitle.trim() || externalPlaylist?.name || 'Imported Playlist',
        description: externalPlaylist?.description,
        cover_image: externalPlaylist?.imageUrl,
      })

      // 3. Add songs in preserved order
      await addSongsToPlaylist(newPlaylist.id, user.id, songsToImport)
      try {
        await refreshPlaylists()
      } catch (refreshErr) {
        console.warn('Playlist refresh non-fatal warning:', refreshErr)
      }

      setCreatedPlaylistId(newPlaylist.id)
      setFinalImportedCount(songsToImport.length)
      setStep('success')
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to create playlist.')
      setStep('preview')
    } finally {
      isSubmittingRef.current = false
    }
  }

  const matchedCount = matchedTracks.filter((t) => t.status === 'MATCHED').length
  const ambiguousCount = matchedTracks.filter((t) => t.status === 'AMBIGUOUS').length
  const unavailableCount = matchedTracks.filter((t) => t.status === 'NOT_FOUND').length
  const importableCount = matchedTracks.filter(
    (t) => (t.status === 'MATCHED' || t.status === 'AMBIGUOUS') && Boolean(t.selectedSong)
  ).length

  return (
    <div className="page import-page" style={{ maxWidth: '860px', margin: '0 auto', padding: '24px 16px' }}>
      {/* Header */}
      <motion.header
        className="page-header"
        initial={{ opacity: 0, y: -15 }}
        animate={{ opacity: 1, y: 0 }}
        style={{ marginBottom: '24px' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Share2 size={26} style={{ color: 'var(--primary, #3b82f6)' }} />
          <h1 style={{ fontSize: '1.8rem', fontWeight: 800, margin: 0 }}>Import Playlist</h1>
        </div>
        <p style={{ color: 'var(--text-muted)', marginTop: '4px', fontSize: '0.95rem' }}>
          Import your favorite playlists directly from Spotify, YouTube, or YouTube Music into HeartTune.
        </p>
      </motion.header>

      {/* STEP 1: Input URL */}
      {step === 'input' && (
        <motion.div
          className="import-card"
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            background: 'var(--bg-card, #121212)',
            border: '1px solid var(--border, rgba(255,255,255,0.1))',
            borderRadius: 'var(--radius-lg, 16px)',
            padding: '24px',
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleStartImport(inputUrl)
            }}
          >
            <label
              style={{
                display: 'block',
                fontWeight: 600,
                fontSize: '0.9rem',
                color: 'var(--text, #fff)',
                marginBottom: '8px',
              }}
            >
              Paste Playlist Link
            </label>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <input
                type="text"
                value={inputUrl}
                onChange={(e) => {
                  setInputUrl(e.target.value)
                  setErrorMessage(null)
                }}
                placeholder="https://open.spotify.com/playlist/... or https://music.youtube.com/playlist?list=..."
                style={{
                  flex: 1,
                  minWidth: '260px',
                  padding: '12px 16px',
                  borderRadius: 'var(--radius, 8px)',
                  background: 'var(--bg-elevated, #1e1e1e)',
                  border: '1px solid var(--border, rgba(255,255,255,0.15))',
                  color: '#fff',
                  fontSize: '0.95rem',
                  outline: 'none',
                }}
              />
              <button
                type="submit"
                className="btn-primary"
                style={{
                  padding: '12px 24px',
                  borderRadius: 'var(--radius, 8px)',
                  background: 'var(--primary, #3b82f6)',
                  color: '#fff',
                  fontWeight: 700,
                  border: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <span>Continue</span>
                <ArrowRight size={18} />
              </button>
            </div>

            {errorMessage && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  color: 'var(--red-primary, #ef4444)',
                  marginTop: '12px',
                  fontSize: '0.9rem',
                }}
              >
                <AlertCircle size={18} />
                <span>{errorMessage}</span>
              </div>
            )}

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: '12px',
                marginTop: '20px',
                paddingTop: '16px',
                borderTop: '1px solid var(--border, rgba(255,255,255,0.08))',
              }}
            >
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Supported apps:</span>
              <span
                style={{
                  padding: '4px 10px',
                  background: 'rgba(29, 185, 84, 0.15)',
                  color: '#1db954',
                  borderRadius: '20px',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                }}
              >
                Spotify
              </span>
              <span
                style={{
                  padding: '4px 10px',
                  background: 'rgba(255, 0, 0, 0.15)',
                  color: '#ff4444',
                  borderRadius: '20px',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                }}
              >
                YouTube Music
              </span>
              <span
                style={{
                  padding: '4px 10px',
                  background: 'rgba(255, 255, 255, 0.08)',
                  color: 'var(--text-secondary, #ccc)',
                  borderRadius: '20px',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                }}
              >
                YouTube
              </span>
            </div>
          </form>
        </motion.div>
      )}

      {/* STEP 2: Fetching / Matching Loading Progress */}
      {(step === 'fetching' || step === 'matching') && (
        <motion.div
          className="import-card"
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          style={{
            background: 'var(--bg-card, #121212)',
            border: '1px solid var(--border, rgba(255,255,255,0.1))',
            borderRadius: 'var(--radius-lg, 16px)',
            padding: '36px 24px',
            textAlign: 'center',
          }}
        >
          <Loader2 size={40} className="spin" style={{ color: 'var(--primary, #3b82f6)', margin: '0 auto 16px' }} />
          <h2 style={{ fontSize: '1.25rem', fontWeight: 700, margin: '0 0 8px 0', color: 'var(--text, #fff)' }}>
            {step === 'fetching' ? 'Connecting to Provider...' : 'Matching Songs with HeartTune Catalog...'}
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: '0 0 20px 0' }}>
            {step === 'fetching'
              ? 'Reading playlist metadata and track records'
              : `Analyzing track titles, artists, and original recordings (${matchProgress.current} / ${matchProgress.total})`}
          </p>

          {step === 'matching' && matchProgress.total > 0 && (
            <div
              style={{
                width: '100%',
                maxWidth: '420px',
                height: '8px',
                background: 'rgba(255,255,255,0.1)',
                borderRadius: '4px',
                margin: '0 auto',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  height: '100%',
                  background: 'var(--primary, #3b82f6)',
                  width: `${(matchProgress.current / matchProgress.total) * 100}%`,
                  transition: 'width 0.15s ease-out',
                }}
              />
            </div>
          )}
        </motion.div>
      )}

      {/* STEP 3: Preview & Confirm UI */}
      {step === 'preview' && externalPlaylist && (
        <motion.div
          className="import-preview"
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}
        >
          {/* Playlist Metadata Header */}
          <div
            style={{
              background: 'var(--bg-card, #121212)',
              border: '1px solid var(--border, rgba(255,255,255,0.1))',
              borderRadius: 'var(--radius-lg, 16px)',
              padding: '20px',
              display: 'flex',
              gap: '20px',
              alignItems: 'center',
              flexWrap: 'wrap',
            }}
          >
            {externalPlaylist.imageUrl ? (
              <div style={{ width: '108px', height: '108px', borderRadius: '12px', overflow: 'hidden', flexShrink: 0 }}>
                <ArtworkImage
                  src={externalPlaylist.imageUrl}
                  alt={externalPlaylist.name}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div
                style={{
                  width: '108px',
                  height: '108px',
                  borderRadius: '12px',
                  background: 'var(--bg-elevated, #222)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Music size={36} style={{ color: 'var(--text-muted)' }} />
              </div>
            )}

            <div style={{ flex: 1, minWidth: '240px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '4px',
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    background:
                      externalPlaylist.provider === 'spotify'
                        ? 'rgba(29, 185, 84, 0.15)'
                        : 'rgba(255, 0, 0, 0.15)',
                    color: externalPlaylist.provider === 'spotify' ? '#1db954' : '#ff4444',
                  }}
                >
                  {externalPlaylist.provider === 'spotify' ? 'Spotify' : 'YouTube'}
                </span>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                  {externalPlaylist.trackCount} source tracks
                </span>
              </div>

              <input
                type="text"
                value={playlistTitle}
                onChange={(e) => setPlaylistTitle(e.target.value)}
                style={{
                  fontSize: '1.4rem',
                  fontWeight: 800,
                  color: '#fff',
                  background: 'transparent',
                  border: '1px solid transparent',
                  borderRadius: '6px',
                  padding: '2px 6px',
                  width: '100%',
                  outline: 'none',
                }}
                onFocus={(e) => (e.target.style.border = '1px solid var(--primary, #3b82f6)')}
                onBlur={(e) => (e.target.style.border = '1px solid transparent')}
              />

              {externalPlaylist.description && (
                <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: '4px 0 0 6px' }}>
                  {externalPlaylist.description}
                </p>
              )}
            </div>

            {/* Import Button */}
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                onClick={handleCreatePlaylist}
                disabled={importableCount === 0}
                style={{
                  padding: '12px 24px',
                  borderRadius: 'var(--radius, 8px)',
                  background: importableCount > 0 ? 'var(--primary, #3b82f6)' : 'rgba(255,255,255,0.1)',
                  color: '#fff',
                  fontWeight: 700,
                  border: 'none',
                  cursor: importableCount > 0 ? 'pointer' : 'not-allowed',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: importableCount > 0 ? '0 4px 14px rgba(59, 130, 246, 0.35)' : 'none',
                }}
              >
                <Sparkles size={18} />
                <span>
                  {ambiguousCount > 0 && matchedCount > 0
                    ? `Import ${importableCount} Songs (${matchedCount} exact, ${ambiguousCount} best matches)`
                    : ambiguousCount > 0 && matchedCount === 0
                    ? `Import ${importableCount} Songs (Best Matches)`
                    : `Import ${matchedCount} Matched Songs`}
                </span>
              </button>

              {ambiguousCount > 0 && (
                <button
                  onClick={() => setActiveTab('ambiguous')}
                  style={{
                    padding: '12px 18px',
                    borderRadius: 'var(--radius, 8px)',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    background: 'rgba(245, 158, 11, 0.1)',
                    color: '#f59e0b',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <HelpCircle size={18} />
                  <span>Review {ambiguousCount} Uncertain</span>
                </button>
              )}
            </div>
          </div>

          {/* Stats Bar & Navigation Tabs */}
          <div
            style={{
              display: 'flex',
              gap: '8px',
              borderBottom: '1px solid var(--border, rgba(255,255,255,0.1))',
              paddingBottom: '12px',
              flexWrap: 'wrap',
            }}
          >
            <button
              onClick={() => setActiveTab('matched')}
              style={{
                padding: '8px 16px',
                borderRadius: '20px',
                fontSize: '0.85rem',
                fontWeight: 600,
                border: activeTab === 'matched' ? '1px solid #10b981' : '1px solid var(--border)',
                background: activeTab === 'matched' ? 'rgba(16, 185, 129, 0.15)' : 'transparent',
                color: activeTab === 'matched' ? '#10b981' : 'var(--text-muted)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <CheckCircle2 size={16} />
              <span>Matched ({matchedCount})</span>
            </button>

            {ambiguousCount > 0 && (
              <button
                onClick={() => setActiveTab('ambiguous')}
                style={{
                  padding: '8px 16px',
                  borderRadius: '20px',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  border: activeTab === 'ambiguous' ? '1px solid #f59e0b' : '1px solid var(--border)',
                  background: activeTab === 'ambiguous' ? 'rgba(245, 158, 11, 0.15)' : 'transparent',
                  color: activeTab === 'ambiguous' ? '#f59e0b' : 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <HelpCircle size={16} />
                <span>Needs Review ({ambiguousCount})</span>
              </button>
            )}

            {unavailableCount > 0 && (
              <button
                onClick={() => setActiveTab('unavailable')}
                style={{
                  padding: '8px 16px',
                  borderRadius: '20px',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  border: activeTab === 'unavailable' ? '1px solid #6b7280' : '1px solid var(--border)',
                  background: activeTab === 'unavailable' ? 'rgba(107, 114, 128, 0.15)' : 'transparent',
                  color: activeTab === 'unavailable' ? '#9ca3af' : 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <XCircle size={16} />
                <span>Unavailable ({unavailableCount})</span>
              </button>
            )}
          </div>

          {/* TAB CONTENT */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {/* 1. Matched Songs Tab */}
            {activeTab === 'matched' && (
              <>
                {matchedCount === 0 ? (
                  ambiguousCount > 0 ? (
                    <div
                      style={{
                        padding: '24px 16px',
                        textAlign: 'center',
                        background: 'rgba(245, 158, 11, 0.05)',
                        borderRadius: '8px',
                        border: '1px solid rgba(245, 158, 11, 0.2)',
                      }}
                    >
                      <p style={{ color: '#f59e0b', margin: 0, fontWeight: 600, fontSize: '0.95rem' }}>
                        All {ambiguousCount} extracted song{ambiguousCount > 1 ? 's are' : ' is'} matched with top candidate guesses!
                      </p>
                      <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: '6px 0 14px' }}>
                        You can import them directly right now or review candidate choices under "Needs Review".
                      </p>
                      <button
                        onClick={() => setActiveTab('ambiguous')}
                        style={{
                          padding: '8px 18px',
                          borderRadius: '6px',
                          background: '#f59e0b',
                          color: '#000',
                          fontWeight: 700,
                          fontSize: '0.85rem',
                          border: 'none',
                          cursor: 'pointer',
                        }}
                      >
                        Review {ambiguousCount} Tracks
                      </button>
                    </div>
                  ) : (
                    <p style={{ color: 'var(--text-muted)', padding: '16px' }}>No songs matched yet.</p>
                  )
                ) : (
                  matchedTracks
                    .filter((t) => t.status === 'MATCHED')
                    .map((item, i) => (
                      <div
                        key={item.externalTrack.externalId || `matched-${i}`}
                        style={{
                          background: 'var(--bg-elevated, #1a1a1a)',
                          border: '1px solid var(--border, rgba(255,255,255,0.06))',
                          borderRadius: 'var(--radius, 8px)',
                          padding: '10px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '12px',
                        }}
                      >
                        <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', width: '24px' }}>
                          {item.externalTrack.position + 1}
                        </span>

                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, color: '#fff', fontSize: '0.92rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {item.selectedSong?.name || item.externalTrack.title}
                          </div>
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {item.selectedSong?.artists?.primary?.map((a) => a.name).join(', ') || item.externalTrack.artists.join(', ')}
                            {item.selectedSong?.album?.name && ` • ${item.selectedSong.album.name}`}
                          </div>
                        </div>

                        <CheckCircle2 size={18} style={{ color: '#10b981', flexShrink: 0 }} />
                      </div>
                    ))
                )}
              </>
            )}

            {/* 2. Ambiguous Songs Tab (Review matches) */}
            {activeTab === 'ambiguous' && (
              <>
                {ambiguousCount === 0 ? (
                  <div style={{ color: '#10b981', padding: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <CheckCircle2 size={18} />
                    <span>All ambiguous tracks have been reviewed or matched!</span>
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        background: 'rgba(245, 158, 11, 0.08)',
                        padding: '12px 16px',
                        borderRadius: '8px',
                        border: '1px solid rgba(245, 158, 11, 0.2)',
                        marginBottom: '8px',
                        flexWrap: 'wrap',
                        gap: '8px',
                      }}
                    >
                      <span style={{ fontSize: '0.85rem', color: '#f59e0b' }}>
                        {ambiguousCount} uncertain track{ambiguousCount > 1 ? 's' : ''}. Best match is pre-selected.
                      </span>
                      <button
                        onClick={handleAcceptAllAmbiguous}
                        style={{
                          padding: '6px 14px',
                          borderRadius: '6px',
                          background: '#10b981',
                          color: '#fff',
                          fontWeight: 600,
                          fontSize: '0.82rem',
                          border: 'none',
                          cursor: 'pointer',
                        }}
                      >
                        ✓ Accept All Top Guesses
                      </button>
                    </div>

                    {matchedTracks
                      .map((item, originalIndex) => ({ item, originalIndex }))
                      .filter(({ item }) => item.status === 'AMBIGUOUS')
                      .map(({ item, originalIndex }) => (
                      <div
                        key={item.externalTrack.externalId || `ambig-${originalIndex}`}
                        style={{
                          background: 'rgba(245, 158, 11, 0.05)',
                          border: '1px solid rgba(245, 158, 11, 0.2)',
                          borderRadius: 'var(--radius-lg, 12px)',
                          padding: '16px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '12px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                          <div>
                            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#f59e0b', textTransform: 'uppercase' }}>
                              Track {item.externalTrack.position + 1} from {externalPlaylist.provider}
                            </div>
                            <div style={{ fontWeight: 700, color: '#fff', fontSize: '1rem', marginTop: '2px' }}>
                              {item.externalTrack.title}
                            </div>
                            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                              {item.externalTrack.artists.join(', ')}
                            </div>
                          </div>

                          <button
                            onClick={() => handleSkipTrack(originalIndex)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '6px',
                              border: '1px solid var(--border)',
                              background: 'transparent',
                              color: 'var(--text-muted)',
                              fontSize: '0.8rem',
                              cursor: 'pointer',
                            }}
                          >
                            Skip track
                          </button>
                        </div>

                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                          Select HeartTune match:
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          {item.candidateSongs.map((candidate, candIdx) => (
                            <button
                              key={`${candidate.id}-${candIdx}`}
                              onClick={() => handleSelectAmbiguousCandidate(originalIndex, candidate)}
                              style={{
                                textAlign: 'left',
                                padding: '10px 14px',
                                borderRadius: '8px',
                                border: '1px solid rgba(255,255,255,0.1)',
                                background: 'var(--bg-elevated, #222)',
                                color: '#fff',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '8px',
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{candidate.name}</div>
                                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                  {candidate.artists?.primary?.map((a) => a.name).join(', ')} • {candidate.album?.name}
                                </div>
                              </div>
                              <span
                                style={{
                                  fontSize: '0.75rem',
                                  padding: '4px 8px',
                                  background: 'var(--primary, #3b82f6)',
                                  borderRadius: '4px',
                                  fontWeight: 600,
                                }}
                              >
                                Choose
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </>
            )}

            {/* 3. Unavailable Songs Tab */}
            {activeTab === 'unavailable' && (
              <>
                {unavailableCount === 0 ? (
                  <p style={{ color: 'var(--text-muted)', padding: '16px' }}>No unavailable tracks.</p>
                ) : (
                  matchedTracks
                    .filter((t) => t.status === 'NOT_FOUND')
                    .map((item, i) => (
                      <div
                        key={item.externalTrack.externalId || `unavail-${i}`}
                        style={{
                          background: 'rgba(255,255,255,0.02)',
                          border: '1px solid rgba(255,255,255,0.05)',
                          borderRadius: 'var(--radius, 8px)',
                          padding: '10px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '12px',
                          opacity: 0.6,
                        }}
                      >
                        <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', width: '24px' }}>
                          {item.externalTrack.position + 1}
                        </span>

                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, color: '#fff', fontSize: '0.9rem' }}>
                            {item.externalTrack.title}
                          </div>
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            {item.externalTrack.artists.join(', ')} • {item.reason || 'Not available'}
                          </div>
                        </div>

                        <XCircle size={18} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                      </div>
                    ))
                )}
              </>
            )}
          </div>
        </motion.div>
      )}

      {/* STEP 4: Success View */}
      {step === 'success' && (
        <motion.div
          className="import-card"
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          style={{
            background: 'var(--bg-card, #121212)',
            border: '1px solid rgba(16, 185, 129, 0.3)',
            borderRadius: 'var(--radius-lg, 16px)',
            padding: '36px 24px',
            textAlign: 'center',
          }}
        >
          <CheckCircle2 size={54} style={{ color: '#10b981', margin: '0 auto 16px' }} />
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: '#fff', marginBottom: '8px' }}>
            Playlist Imported Successfully!
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', marginBottom: '20px' }}>
            Imported {finalImportedCount} of {externalPlaylist?.trackCount || finalImportedCount} songs into{' '}
            <strong style={{ color: '#fff' }}>"{playlistTitle}"</strong>.
          </p>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              maxWidth: '380px',
              margin: '0 auto 24px',
              textAlign: 'left',
              background: 'rgba(255,255,255,0.04)',
              padding: '16px 20px',
              borderRadius: '12px',
              border: '1px solid var(--border)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#10b981', fontSize: '0.9rem', fontWeight: 600 }}>
              <CheckCircle2 size={16} />
              <span>{finalImportedCount} songs imported into HeartTune</span>
            </div>
            {unavailableCount > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#9ca3af', fontSize: '0.88rem' }}>
                <XCircle size={16} />
                <span>{unavailableCount} track{unavailableCount > 1 ? 's' : ''} unavailable in catalog</span>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
            {createdPlaylistId && (
              <Link
                to={`/playlist/${createdPlaylistId}`}
                className="btn-primary"
                style={{
                  padding: '12px 24px',
                  borderRadius: 'var(--radius, 8px)',
                  background: 'var(--primary, #3b82f6)',
                  color: '#fff',
                  fontWeight: 700,
                  textDecoration: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <ListMusic size={18} />
                <span>Open Playlist</span>
              </Link>
            )}

            <button
              onClick={() => {
                setStep('input')
                setInputUrl('')
                setExternalPlaylist(null)
                setMatchedTracks([])
              }}
              style={{
                padding: '12px 20px',
                borderRadius: 'var(--radius, 8px)',
                background: 'transparent',
                border: '1px solid var(--border)',
                color: 'var(--text-muted)',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <RotateCcw size={16} />
              <span>Import Another</span>
            </button>
          </div>
        </motion.div>
      )}

      {/* STEP 5: Error View */}
      {step === 'error' && (
        <motion.div
          className="import-card"
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          style={{
            background: 'var(--bg-card, #121212)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: 'var(--radius-lg, 16px)',
            padding: '36px 24px',
            textAlign: 'center',
          }}
        >
          <AlertCircle size={48} style={{ color: 'var(--red-primary, #ef4444)', margin: '0 auto 16px' }} />
          <h2 style={{ fontSize: '1.3rem', fontWeight: 700, color: '#fff', marginBottom: '8px' }}>
            Import Could Not Be Completed
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', maxWidth: '460px', margin: '0 auto 24px' }}>
            {errorMessage || 'This playlist is unavailable, private, or could not be accessed.'}
          </p>

          <button
            onClick={() => {
              setStep('input')
              setErrorMessage(null)
            }}
            style={{
              padding: '10px 20px',
              borderRadius: 'var(--radius, 8px)',
              background: 'var(--primary, #3b82f6)',
              color: '#fff',
              fontWeight: 700,
              border: 'none',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <RotateCcw size={16} />
            <span>Try Another Link</span>
          </button>
        </motion.div>
      )}
    </div>
  )
}
