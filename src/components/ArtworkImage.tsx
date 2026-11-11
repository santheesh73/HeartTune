'use client'

import Image from 'next/image'
import { memo, useEffect, useMemo, useState } from 'react'
import {
  FALLBACK_ARTWORK_URL,
  normalizeArtworkUrl,
  isJioSaavnArtworkUrl,
  proxyArtworkUrl,
  mirrorArtworkUrl,
  resizeArtworkUrl,
} from '../lib/utils/artwork'
import { getArtworkBlob } from '../utils/downloads'

export interface ArtworkImageProps {
  src?: string | null
  alt: string
  className?: string
  priority?: boolean
  loading?: 'eager' | 'lazy'
  sizes?: string
  fallbackSrcs?: string[]
  songId?: string
}

function ArtworkImageComponent({
  src,
  alt,
  className = '',
  priority = false,
  loading = 'eager',
  sizes = '(max-width: 640px) 96px, 200px',
  fallbackSrcs = [],
  songId,
}: ArtworkImageProps) {
  const candidateKey = `${src || ''}|${fallbackSrcs.join('|')}|${songId || ''}`
  const candidates = useMemo(() => {
    const urls = new Set<string>()
    for (const value of [src, ...fallbackSrcs]) {
      const safeUrl = normalizeArtworkUrl(value)
      if (safeUrl) {
        urls.add(safeUrl)
        if (isJioSaavnArtworkUrl(safeUrl)) {
          const resized500 = resizeArtworkUrl(safeUrl, '500x500')
          const resized150 = resizeArtworkUrl(safeUrl, '150x150')
          const resized50 = resizeArtworkUrl(safeUrl, '50x50')
          if (resized500) urls.add(resized500)
          if (resized150) urls.add(resized150)
          if (resized50) urls.add(resized50)
          const proxy = proxyArtworkUrl(safeUrl)
          if (proxy) urls.add(proxy)
          const mirror = mirrorArtworkUrl(safeUrl, '500x500')
          if (mirror) urls.add(mirror)
        }
      }
    }
    urls.add(FALLBACK_ARTWORK_URL)
    return Array.from(urls)
  // candidateKey captures the string values without depending on an unstable array prop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidateKey])
  const [candidateIndex, setCandidateIndex] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [localBlobUrl, setLocalBlobUrl] = useState<string | null>(null)
  const [isOfflineMode, setIsOfflineMode] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  )

  useEffect(() => {
    const handleOnline = () => setIsOfflineMode(false)
    const handleOffline = () => setIsOfflineMode(true)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  useEffect(() => {
    setCandidateIndex(0)
    setLoaded(false)
  }, [candidateKey])

  const activeSrc = candidates[candidateIndex] || FALLBACK_ARTWORK_URL

  useEffect(() => {
    let active = true
    let createdUrl: string | null = null

    async function loadLocalArtwork() {
      try {
        // 1. Try with songId directly or activeSrc
        let blob: Blob | null = null
        if (songId) {
          blob = await getArtworkBlob(activeSrc, songId)
        }

        // 2. Try candidates in priority order if not found
        if (!blob) {
          for (const cand of candidates) {
            if (!active) return
            if (!cand || cand === FALLBACK_ARTWORK_URL) continue
            blob = await getArtworkBlob(cand, songId)
            if (blob) break
          }
        }

        if (!active) return

        if (blob) {
          createdUrl = URL.createObjectURL(blob)
          setLocalBlobUrl(createdUrl)
        } else {
          setLocalBlobUrl(null)
        }
      } catch {
        if (active) setLocalBlobUrl(null)
      }
    }

    void loadLocalArtwork()
    return () => {
      active = false
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl)
      }
    }
  }, [activeSrc, candidates, songId])

  const effectiveSrc = localBlobUrl || (isOfflineMode ? FALLBACK_ARTWORK_URL : activeSrc)

  return (
    <Image
      src={effectiveSrc}
      alt={alt}
      width={500}
      height={500}
      sizes={sizes}
      priority={priority}
      loading={priority ? 'eager' : loading}
      decoding="async"
      unoptimized={true}
      placeholder="empty"
      referrerPolicy="no-referrer"
      crossOrigin="anonymous"
      className={`${className} artwork-image ${loaded ? 'artwork-image-loaded' : 'artwork-image-loading'}`.trim()}
      onLoad={() => {
        setLoaded((prev) => (prev ? prev : true))
      }}
      onError={(e) => {
        if (localBlobUrl) {
          setLocalBlobUrl(null)
          return
        }
        if (isOfflineMode) {
          setLoaded(false)
          return
        }
        setLoaded(false)
        setCandidateIndex((current) => {
          if (current + 1 < candidates.length) {
            return current + 1
          }
          if (e.currentTarget && e.currentTarget.src !== FALLBACK_ARTWORK_URL) {
            e.currentTarget.src = FALLBACK_ARTWORK_URL
          }
          return current
        })
      }}
    />
  )
}

const ArtworkImage = memo(ArtworkImageComponent)
export default ArtworkImage
