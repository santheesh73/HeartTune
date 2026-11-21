import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Smartphone, FolderDown, Check, Loader2, ChevronRight, Ban, Music, FileText, Image as ImageIcon } from 'lucide-react'
import type { Song } from '../types'
import { useLibrary, type DownloadPackageType } from '../context/LibraryContext'
import SongArtwork from './SongArtwork'

interface DownloadDestinationModalProps {
  isOpen: boolean
  onClose: () => void
  song: Song | null
}

export default function DownloadDestinationModal({
  isOpen,
  onClose,
  song,
}: DownloadDestinationModalProps) {
  const {
    isDownloadedInsideApp,
    isDownloadedLocally,
    downloadingAppIds,
    downloadingLocalIds,
    downloadInsideApp,
    downloadToDevice,
    cancelDownload,
  } = useLibrary()

  const [selectedPackage, setSelectedPackage] = useState<DownloadPackageType>('full')

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!song) return null

  const isAppDownloaded = isDownloadedInsideApp(song.id)
  const isLocalDownloaded = isDownloadedLocally(song.id)
  const isAppDownloading = downloadingAppIds.has(song.id)
  const isLocalDownloading = downloadingLocalIds.has(song.id)

  const artistName = song.artists?.primary?.map((a) => a.name).join(', ') || 'Unknown Artist'

  const handleAppDownloadClick = async () => {
    if (isAppDownloading) return
    try {
      await downloadInsideApp(song, selectedPackage)
    } catch {
      // Handled in LibraryContext
    }
  }

  const handleLocalDownloadClick = async () => {
    if (isLocalDownloading) return
    try {
      await downloadToDevice(song)
    } catch {
      // Handled in LibraryContext
    }
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="download-modal-title"
        >
          {/* Backdrop Overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0, 0, 0, 0.65)',
              backdropFilter: 'blur(8px)',
              WebkitBackdropFilter: 'blur(8px)',
            }}
          />

          {/* Modal / Bottom Sheet Container */}
          <motion.div
            initial={{ y: '100%', opacity: 0.8 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            style={{
              position: 'relative',
              width: '100%',
              maxWidth: '480px',
              background: 'rgba(20, 20, 26, 0.97)',
              backdropFilter: 'blur(30px)',
              WebkitBackdropFilter: 'blur(30px)',
              borderTopLeftRadius: '24px',
              borderTopRightRadius: '24px',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              boxShadow: '0 -16px 40px rgba(0, 0, 0, 0.8)',
              padding: '20px 20px calc(24px + env(safe-area-inset-bottom, 16px))',
              color: '#fff',
              zIndex: 10000,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sheet Handle */}
            <div
              style={{
                width: '36px',
                height: '4px',
                borderRadius: '9999px',
                background: 'rgba(255, 255, 255, 0.28)',
                margin: '0 auto 16px',
              }}
            />

            {/* Header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                marginBottom: '16px',
              }}
            >
              <div>
                <h2
                  id="download-modal-title"
                  style={{
                    fontSize: '1.15rem',
                    fontWeight: 600,
                    margin: '0 0 3px',
                    color: '#fff',
                    letterSpacing: '-0.01em',
                  }}
                >
                  Download this song
                </h2>
                <p
                  style={{
                    fontSize: '0.82rem',
                    color: 'rgba(255, 255, 255, 0.55)',
                    margin: 0,
                  }}
                >
                  Choose where you&apos;d like to save it
                </p>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: 'none',
                  borderRadius: '50%',
                  width: '32px',
                  height: '32px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'rgba(255, 255, 255, 0.7)',
                  cursor: 'pointer',
                  transition: 'background 0.15s ease',
                }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Song Preview Banner */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: '10px 12px',
                background: 'rgba(255, 255, 255, 0.04)',
                borderRadius: '14px',
                marginBottom: '16px',
                border: '1px solid rgba(255, 255, 255, 0.06)',
              }}
            >
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '10px',
                  overflow: 'hidden',
                  flexShrink: 0,
                  position: 'relative',
                  background: 'rgba(255, 255, 255, 0.08)',
                }}
              >
                <SongArtwork
                  images={song.image}
                  alt={song.name}
                  className="w-full h-full object-cover"
                  size="150x150"
                  songId={song.id}
                />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p
                  style={{
                    fontSize: '0.925rem',
                    fontWeight: 600,
                    margin: '0 0 2px',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {song.name}
                </p>
                <p
                  style={{
                    fontSize: '0.8rem',
                    color: 'rgba(255, 255, 255, 0.55)',
                    margin: 0,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {artistName}
                </p>
              </div>
            </div>

            {/* Intelligent Package Choice */}
            <div style={{ marginBottom: '16px' }}>
              <p
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: 'rgba(255, 255, 255, 0.45)',
                  margin: '0 0 8px 2px',
                }}
              >
                Download Package
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                {[
                  { id: 'audio_only' as const, label: 'Audio only', size: '~6.8 MB', icon: Music },
                  { id: 'audio_lyrics' as const, label: 'Audio + lyrics', size: '~7.1 MB', icon: FileText },
                  { id: 'full' as const, label: 'Full experience', size: '~8.2 MB', icon: ImageIcon },
                ].map((pkg) => {
                  const isSelected = selectedPackage === pkg.id
                  const Icon = pkg.icon
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => setSelectedPackage(pkg.id)}
                      style={{
                        padding: '10px 8px',
                        borderRadius: '12px',
                        background: isSelected ? 'rgba(244, 63, 94, 0.12)' : 'rgba(255, 255, 255, 0.04)',
                        border: isSelected ? '1px solid rgba(244, 63, 94, 0.5)' : '1px solid rgba(255, 255, 255, 0.07)',
                        color: isSelected ? '#fff' : 'rgba(255, 255, 255, 0.7)',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '4px',
                        cursor: 'pointer',
                        transition: 'all 0.16s ease',
                        textAlign: 'center',
                      }}
                    >
                      <Icon size={16} color={isSelected ? '#fb7185' : 'currentColor'} />
                      <span style={{ fontSize: '0.78rem', fontWeight: 600, lineHeight: 1.2 }}>{pkg.label}</span>
                      <span style={{ fontSize: '0.68rem', color: 'rgba(255, 255, 255, 0.45)' }}>{pkg.size}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Destination Option 1: Download inside app */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                marginBottom: '16px',
              }}
            >
              <button
                type="button"
                onClick={handleAppDownloadClick}
                disabled={isAppDownloading}
                aria-label="Download inside app"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '14px',
                  padding: '12px 14px',
                  background: isAppDownloaded
                    ? 'rgba(16, 185, 129, 0.06)'
                    : 'rgba(255, 255, 255, 0.04)',
                  border: isAppDownloaded
                    ? '1px solid rgba(16, 185, 129, 0.25)'
                    : '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: '14px',
                  cursor: isAppDownloading ? 'not-allowed' : 'pointer',
                  textAlign: 'left',
                  width: '100%',
                  color: '#fff',
                  transition: 'all 0.16s ease',
                }}
              >
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '10px',
                    background: isAppDownloaded
                      ? 'rgba(16, 185, 129, 0.15)'
                      : 'rgba(255, 255, 255, 0.06)',
                    color: isAppDownloaded ? '#34d399' : 'rgba(255, 255, 255, 0.85)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Smartphone size={20} />
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: '0.94rem', fontWeight: 600 }}>
                      Download inside app
                    </span>
                    {isAppDownloaded && (
                      <span
                        style={{
                          fontSize: '0.7rem',
                          padding: '1px 7px',
                          borderRadius: '8px',
                          background: 'rgba(16, 185, 129, 0.15)',
                          color: '#34d399',
                          border: '1px solid rgba(16, 185, 129, 0.25)',
                          fontWeight: 600,
                        }}
                      >
                        Available offline
                      </span>
                    )}
                  </div>
                  <p
                    style={{
                      fontSize: '0.78rem',
                      color: 'rgba(255, 255, 255, 0.52)',
                      margin: '2px 0 0',
                    }}
                  >
                    {isAppDownloading
                      ? 'Downloading inside Hearttune...'
                      : isAppDownloaded
                      ? 'Already saved for offline listening in Hearttune'
                      : 'Save for offline listening in Hearttune'}
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center' }}>
                  {isAppDownloading ? (
                    <Loader2 size={18} className="spin text-rose-500" />
                  ) : isAppDownloaded ? (
                    <Check size={18} style={{ color: '#34d399' }} />
                  ) : (
                    <ChevronRight size={18} style={{ opacity: 0.4 }} />
                  )}
                </div>
              </button>

              {/* Destination Option 2: Download locally */}
              <button
                type="button"
                onClick={handleLocalDownloadClick}
                disabled={isLocalDownloading}
                aria-label="Download locally"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '14px',
                  padding: '12px 14px',
                  background: isLocalDownloaded
                    ? 'rgba(59, 130, 246, 0.06)'
                    : 'rgba(255, 255, 255, 0.04)',
                  border: isLocalDownloaded
                    ? '1px solid rgba(59, 130, 246, 0.25)'
                    : '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: '14px',
                  cursor: isLocalDownloading ? 'not-allowed' : 'pointer',
                  textAlign: 'left',
                  width: '100%',
                  color: '#fff',
                  transition: 'all 0.16s ease',
                }}
              >
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '10px',
                    background: isLocalDownloaded
                      ? 'rgba(59, 130, 246, 0.15)'
                      : 'rgba(255, 255, 255, 0.06)',
                    color: isLocalDownloaded ? '#60a5fa' : 'rgba(255, 255, 255, 0.85)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <FolderDown size={20} />
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: '0.94rem', fontWeight: 600 }}>
                      Download locally
                    </span>
                    {isLocalDownloaded && (
                      <span
                        style={{
                          fontSize: '0.7rem',
                          padding: '1px 7px',
                          borderRadius: '8px',
                          background: 'rgba(59, 130, 246, 0.15)',
                          color: '#60a5fa',
                          border: '1px solid rgba(59, 130, 246, 0.25)',
                          fontWeight: 600,
                        }}
                      >
                        Saved on device
                      </span>
                    )}
                  </div>
                  <p
                    style={{
                      fontSize: '0.78rem',
                      color: 'rgba(255, 255, 255, 0.52)',
                      margin: '2px 0 0',
                    }}
                  >
                    {isLocalDownloading
                      ? 'Downloading to device...'
                      : isLocalDownloaded
                      ? 'Already saved to your device. Tap to download again'
                      : 'Save the audio file to your device'}
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center' }}>
                  {isLocalDownloading ? (
                    <Loader2 size={18} className="spin text-blue-400" />
                  ) : isLocalDownloaded ? (
                    <Check size={18} style={{ color: '#60a5fa' }} />
                  ) : (
                    <ChevronRight size={18} style={{ opacity: 0.4 }} />
                  )}
                </div>
              </button>
            </div>

            {/* Active Download Cancellation if in progress */}
            {(isAppDownloading || isLocalDownloading) && (
              <div style={{ marginBottom: '14px', textAlign: 'center' }}>
                <button
                  type="button"
                  onClick={() => cancelDownload(song.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: 'rgba(239, 68, 68, 0.15)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    color: '#ef4444',
                    padding: '8px 16px',
                    borderRadius: '20px',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <Ban size={15} /> Cancel Download
                </button>
              </div>
            )}

            {/* Cancel / Close button */}
            <button
              type="button"
              onClick={onClose}
              style={{
                width: '100%',
                padding: '11px',
                background: 'rgba(255, 255, 255, 0.06)',
                border: '1px solid rgba(255, 255, 255, 0.06)',
                borderRadius: '12px',
                color: 'rgba(255, 255, 255, 0.85)',
                fontSize: '0.9rem',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'background 0.15s ease',
              }}
            >
              Cancel
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
