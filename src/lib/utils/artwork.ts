import type { ImageQuality } from '../../types'

export const FALLBACK_ARTWORK_URL = '/images/default-album.svg'
export const JIOSAAVN_ARTWORK_HOST = 'c.saavncdn.com'
// Bump when proxy behavior changes so Next/Image and service-worker caches do
// not keep an old 200 response containing the branded fallback image.
export const ARTWORK_PROXY_VERSION = '5'

const SUPPORTED_SIZES = new Set(['50x50', '150x150', '500x500'])

export function normalizeArtworkSize(size?: string) {
  return size && SUPPORTED_SIZES.has(size) ? size : '500x500'
}

/** Returns a safe HTTPS or local artwork URL, or an empty string for invalid input. */
export function normalizeArtworkUrl(value?: string | null) {
  if (!value) return ''

  const normalized = value.trim().replace(/&amp;/gi, '&')
  if (!normalized) return ''
  if (normalized.startsWith('/')) return normalized.startsWith('//') ? `https:${normalized}` : normalized

  try {
    const parsed = new URL(normalized.startsWith('http://')
      ? `https://${normalized.slice('http://'.length)}`
      : normalized)
    return parsed.protocol === 'https:' ? parsed.toString() : ''
  } catch {
    return ''
  }
}

export function resizeArtworkUrl(value: string, requestedSize = '500x500') {
  const url = normalizeArtworkUrl(value)
  if (!url) return ''

  const size = normalizeArtworkSize(requestedSize)
  return url
    .replace(/(?:500|300|250|150|50)x(?:500|300|250|150|50)0*\b/gi, size)
    .replace(/_(?:500|300|250|150|50)0*\.(?=[a-z]+(?:\?|$))/gi, `_${size.split('x')[0]}.`)
}

export function isJioSaavnArtworkUrl(value?: string | null) {
  const normalized = normalizeArtworkUrl(value)
  if (!normalized) return false

  try {
    const parsed = new URL(normalized)
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === JIOSAAVN_ARTWORK_HOST || parsed.hostname.endsWith('.saavncdn.com'))
    )
  } catch {
    return false
  }
}



export function proxyArtworkUrl(value?: string | null) {
  const normalized = normalizeArtworkUrl(value)
  return isJioSaavnArtworkUrl(normalized)
    ? `/api/artwork?v=${ARTWORK_PROXY_VERSION}&url=${encodeURIComponent(normalized)}`
    : normalized
}

/** Independent HTTPS fallback for JioSaavn CDN outages and TLS failures. */
export function mirrorArtworkUrl(value?: string | null, requestedSize = '500x500') {
  const resized = resizeArtworkUrl(value || '', requestedSize)
  const normalized = normalizeArtworkUrl(resized || value)
  if (!isJioSaavnArtworkUrl(normalized)) return ''

  const pixels = normalizeArtworkSize(requestedSize).split('x')[0]
  const mirror = new URL('https://wsrv.nl/')
  const source = new URL(normalized)
  mirror.searchParams.set('url', `${source.host}${source.pathname}${source.search}`)
  mirror.searchParams.set('w', pixels)
  mirror.searchParams.set('h', pixels)
  mirror.searchParams.set('fit', 'cover')
  mirror.searchParams.set('output', 'webp')
  return mirror.toString()
}

function addOriginalCandidate(urls: Set<string>, value: string) {
  const original = normalizeArtworkUrl(value)
  if (original) {
    const sanitized = resizeArtworkUrl(original)
    if (sanitized && sanitized !== original) {
      urls.add(sanitized)
    }
    urls.add(original)
  }
}

function addRecoveryCandidates(urls: Set<string>, value: string, size: string) {
  const original = normalizeArtworkUrl(value)
  if (!isJioSaavnArtworkUrl(original)) return

  urls.add(proxyArtworkUrl(original))
  urls.add(mirrorArtworkUrl(original, size))
}

export function getArtworkCandidates(images?: ImageQuality[] | string | null, preferredSize = '500x500') {
  const size = normalizeArtworkSize(preferredSize)
  const urls = new Set<string>()

  if (typeof images === 'string' && images) {
    addOriginalCandidate(urls, images)
    addRecoveryCandidates(urls, images, size)
  } else if (Array.isArray(images)) {
    const safeImages = images.filter((image) => image && typeof image.url === 'string')
    const preferred = safeImages.find((image) => image.quality === size)
    const qualityScore = (q?: string) => (q === '500x500' ? 3 : q === '150x150' ? 2 : 1)
    const remaining = safeImages
      .filter((image) => image !== preferred)
      .sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality))
    const orderedImages = preferred ? [preferred, ...remaining] : remaining

    // Attempt the exact catalog URLs before any proxy, mirror, or fallback.
    for (const image of orderedImages) addOriginalCandidate(urls, image.url)
    for (const image of orderedImages) addRecoveryCandidates(urls, image.url, size)
  }

  urls.delete('')
  urls.add(FALLBACK_ARTWORK_URL)
  return Array.from(urls)
}

export function getArtworkUrl(images?: ImageQuality[] | string | null, preferredSize = '500x500') {
  return getArtworkCandidates(images, preferredSize)[0] || FALLBACK_ARTWORK_URL
}

/** Use this when artwork must be persisted; proxy URLs are intentionally excluded. */
export function getSourceArtworkUrl(images?: ImageQuality[] | string | null, preferredSize = '500x500') {
  if (typeof images === 'string' && images) {
    const url = resizeArtworkUrl(images, preferredSize)
    if (url && url !== FALLBACK_ARTWORK_URL) return url
  }
  const size = normalizeArtworkSize(preferredSize)
  const safeList = Array.isArray(images) ? images : []
  const preferred = safeList.find((image) => image?.quality === size)
  const orderedImages = preferred ? [preferred, ...safeList.filter((image) => image !== preferred)] : safeList
  for (const image of orderedImages || []) {
    const url = resizeArtworkUrl(image?.url || '', size)
    if (url && url !== FALLBACK_ARTWORK_URL) return url
  }
  return ''
}

/**
 * Preloads album artwork into browser image cache with asynchronous decoding.
 * Guarantees zero visual flash when Now Playing, Mini Player, or album views mount.
 */
export function preloadArtwork(images?: ImageQuality[] | string | null, preferredSize = '500x500') {
  if (typeof window === 'undefined') return
  const url = getArtworkUrl(images, preferredSize)
  if (!url || url === FALLBACK_ARTWORK_URL) return

  try {
    const img = new Image()
    // Same request mode as ArtworkImage, so the preloaded copy can be reused.
    img.crossOrigin = 'anonymous'
    img.src = url
    if ('decode' in img) {
      img.decode().catch(() => {})
    }
  } catch {
    // Silent ignore
  }
}

