import { useEffect, useRef, useState, useMemo } from 'react'
import type { ImageQuality } from '../types'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from './ArtworkImage'

interface SongArtworkProps {
  images?: ImageQuality[] | string | null
  alt?: string
  className?: string
  size?: string
  loading?: 'eager' | 'lazy'
  priority?: boolean
  songId?: string
}

interface TrackArtworkState {
  songId?: string
  images?: ImageQuality[] | string | null
  alt?: string
}

export default function SongArtwork({
  images,
  alt = '',
  className = '',
  size = '500x500',
  loading = 'eager',
  priority = false,
  songId,
}: SongArtworkProps) {
  const isHighPriority = priority || loading === 'eager'

  const [previousTrack, setPreviousTrack] = useState<TrackArtworkState | null>(null)
  const [isCrossfading, setIsCrossfading] = useState(false)
  const prevSongIdRef = useRef(songId)
  const prevTrackDataRef = useRef<TrackArtworkState>({ songId, images, alt })
  const transitionVersionRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!isHighPriority) {
      prevSongIdRef.current = songId
      prevTrackDataRef.current = { songId, images, alt }
      return
    }

    if (songId === prevSongIdRef.current) {
      prevTrackDataRef.current = { songId, images, alt }
      return
    }

    // New track detected: trigger smooth 2-layer visual transition
    const outgoing = { ...prevTrackDataRef.current }
    prevSongIdRef.current = songId
    prevTrackDataRef.current = { songId, images, alt }

    const newVersion = ++transitionVersionRef.current
    if (timerRef.current) {
      clearTimeout(timerRef.current)
    }

    // Retain outgoing artwork in Layer A
    setPreviousTrack(outgoing)
    setIsCrossfading(true)

    // Settle transition after 700ms
    timerRef.current = setTimeout(() => {
      if (transitionVersionRef.current === newVersion) {
        setPreviousTrack(null)
        setIsCrossfading(false)
      }
    }, 700)

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    }
  }, [songId, images, alt, isHighPriority])

  const sizesProp = useMemo(
    () => (size === '150x150' ? '(max-width: 640px) 56px, 150px' : '(max-width: 640px) 50vw, 240px'),
    [size]
  )

  if (!isHighPriority || !previousTrack) {
    const candidates = getArtworkCandidates(images, size)
    return (
      <ArtworkImage
        src={candidates[0]}
        fallbackSrcs={candidates.slice(1)}
        alt={alt}
        className={className}
        priority={priority}
        loading={loading}
        sizes={sizesProp}
        songId={songId}
      />
    )
  }

  const prevCandidates = getArtworkCandidates(previousTrack.images, size)
  const currCandidates = getArtworkCandidates(images, size)

  return (
    <div className={`relative overflow-hidden ${className}`} style={{ isolation: 'isolate' }}>
      {/* Layer A (Outgoing Artwork Layer) */}
      <div
        className="absolute inset-0 w-full h-full pointer-events-none"
        style={{
          opacity: isCrossfading ? 0 : 1,
          transition: 'opacity 700ms cubic-bezier(0.4, 0, 0.2, 1)',
          zIndex: 1,
        }}
      >
        <ArtworkImage
          src={prevCandidates[0]}
          fallbackSrcs={prevCandidates.slice(1)}
          alt={previousTrack.alt || alt}
          className="w-full h-full object-cover"
          priority
          sizes={sizesProp}
          songId={previousTrack.songId}
        />
      </div>

      {/* Layer B (Incoming Artwork Layer) */}
      <div
        className="w-full h-full"
        style={{
          opacity: isCrossfading ? 1 : 0,
          transition: 'opacity 700ms cubic-bezier(0.4, 0, 0.2, 1)',
          zIndex: 2,
        }}
      >
        <ArtworkImage
          src={currCandidates[0]}
          fallbackSrcs={currCandidates.slice(1)}
          alt={alt}
          className="w-full h-full object-cover"
          priority
          sizes={sizesProp}
          songId={songId}
        />
      </div>
    </div>
  )
}
