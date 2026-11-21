import { proxyArtworkUrl, mirrorArtworkUrl } from '../lib/utils/artwork'

export interface SongTheme {
  accent: string
  accentLight: string
  accentDark: string
  accentSoft: string
  accentGlow: string
  accentContrast: string
  secondary: string
  secondaryGlow: string
  surface: string
  surfaceStrong: string
  surfaceSoft: string
}

const themeCache = new Map<string, SongTheme>()
const MAX_THEME_CACHE = 150

function setInThemeCache(key: string, theme: SongTheme) {
  if (themeCache.size >= MAX_THEME_CACHE) {
    const oldestKey = themeCache.keys().next().value
    if (oldestKey) themeCache.delete(oldestKey)
  }
  themeCache.set(key, theme)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h = 0
  let s = 0
  const l = (max + min) / 2

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0)
        break
      case g:
        h = (b - r) / d + 2
        break
      case b:
        h = (r - g) / d + 4
        break
    }
    h /= 6
  }

  return [h * 360, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360
  s = clamp(s, 0, 1)
  l = clamp(l, 0, 1)

  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r: number
  let g: number
  let b: number

  if (h < 60) {
    r = c
    g = x
    b = 0
  } else if (h < 120) {
    r = x
    g = c
    b = 0
  } else if (h < 180) {
    r = 0
    g = c
    b = x
  } else if (h < 240) {
    r = 0
    g = x
    b = c
  } else if (h < 300) {
    r = x
    g = 0
    b = c
  } else {
    r = c
    g = 0
    b = x
  }

  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ]
}

function toRgbString(r: number, g: number, b: number): string {
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`
}

function toRgbaString(r: number, g: number, b: number, a: number): string {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a})`
}

export function buildThemeFromHsl(
  h: number,
  s: number,
  l: number,
  secondaryH?: number
): SongTheme {
  const targetS = clamp(s * 1.25, 0.65, 0.98)
  const targetL = clamp(l, 0.50, 0.66)

  const [accR, accG, accB] = hslToRgb(h, targetS, targetL)
  const [lightR, lightG, lightB] = hslToRgb(h, targetS, clamp(targetL + 0.12, 0, 0.85))
  const [darkR, darkG, darkB] = hslToRgb(h, targetS, clamp(targetL - 0.10, 0.22, 1))

  // Secondary color stays harmoniously close to the dominant hue (preventing muddy clashing colors)
  const secHue = secondaryH !== undefined ? secondaryH : (h + 12) % 360
  const [secR, secG, secB] = hslToRgb(secHue, clamp(targetS * 0.95, 0.60, 0.98), targetL)

  // Surface colors: deep solid dark tones with rich artwork theme color, solid with less transparency
  const [surfR, surfG, surfB] = hslToRgb(h, clamp(targetS * 0.28, 0.18, 0.40), 0.08)
  const [surfStrongR, surfStrongG, surfStrongB] = hslToRgb(h, clamp(targetS * 0.22, 0.12, 0.32), 0.045)
  const [surfSoftR, surfSoftG, surfSoftB] = hslToRgb(h, clamp(targetS * 0.34, 0.22, 0.46), 0.12)

  return {
    accent: toRgbString(accR, accG, accB),
    accentLight: toRgbString(lightR, lightG, lightB),
    accentDark: toRgbString(darkR, darkG, darkB),
    accentSoft: toRgbaString(accR, accG, accB, 0.28),
    accentGlow: toRgbaString(accR, accG, accB, 0.52),
    accentContrast: targetL > 0.72 ? '#0b0b0e' : '#ffffff',
    secondary: toRgbString(secR, secG, secB),
    secondaryGlow: toRgbaString(secR, secG, secB, 0.42),
    surface: toRgbString(surfR, surfG, surfB),
    surfaceStrong: toRgbString(surfStrongR, surfStrongG, surfStrongB),
    surfaceSoft: toRgbaString(surfSoftR, surfSoftG, surfSoftB, 0.90),
  }
}

export function fallbackTheme(_seed?: string): SongTheme {
  void _seed
  // Graceful brand Rose/Red default matching HeartTune identity (hue: 346)
  // Ensures fallback never produces discordant random lime greens or muddy hues
  return buildThemeFromHsl(346, 0.82, 0.52, 358)
}

async function tryLoadImage(src: string): Promise<HTMLImageElement> {
  if (!src) throw new Error('Empty image src')

  // Fast path 1: Check if this image was already loaded in the DOM (e.g. from <img> or ArtworkImage)
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const cleanSrc = src.split('?')[0]
    const existingImgs = Array.from(document.querySelectorAll('img'))
    const match = existingImgs.find((img) => {
      if (!img.complete || img.naturalWidth <= 0) return false
      const s = img.src || ''
      const cs = img.currentSrc || ''
      if (s.includes(cleanSrc) || cs.includes(cleanSrc)) return true
      const decodedS = decodeURIComponent(s)
      const decodedCs = decodeURIComponent(cs)
      return decodedS.includes(cleanSrc) || decodedCs.includes(cleanSrc)
    })
    if (match) {
      try {
        const testCanvas = document.createElement('canvas')
        testCanvas.width = 1
        testCanvas.height = 1
        const testCtx = testCanvas.getContext('2d', { willReadFrequently: true })
        if (testCtx) {
          testCtx.drawImage(match, 0, 0, 1, 1)
          testCtx.getImageData(0, 0, 1, 1) // Verify canvas is clean and not tainted
          return match
        }
      } catch {
        // Tainted canvas, proceed to CORS fetch
      }
    }
  }

  // Fast path 2: Standard HTMLImageElement with CORS (works immediately with CDN cache in ~10ms)
  try {
    const imgResult = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.decoding = 'async'
      const timer = setTimeout(() => {
        img.src = ''
        reject(new Error(`Timeout loading image: ${src}`))
      }, 8000)

      img.onload = () => {
        clearTimeout(timer)
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve(img)
        } else {
          reject(new Error(`Zero dimension image from ${src}`))
        }
      }
      img.onerror = () => {
        clearTimeout(timer)
        reject(new Error(`Failed to load image: ${src}`))
      }
      img.src = src
      if (img.complete && img.naturalWidth > 0) {
        clearTimeout(timer)
        resolve(img)
      }
    })
    return imgResult
  } catch {
    // Proceed to blob fetch if direct Image element fails
  }

  // Fast path 3: Try fetch with blob URL & 8s timeout (prevents canvas tainting)
  try {
    const res = await fetch(src, {
      mode: 'cors',
      credentials: 'omit',
      signal: AbortSignal.timeout(8000),
    })
    if (res.ok) {
      const blob = await res.blob()
      if (blob.type.startsWith('image/')) {
        return await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image()
          const objectUrl = URL.createObjectURL(blob)
          img.onload = () => {
            URL.revokeObjectURL(objectUrl)
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              resolve(img)
            } else {
              reject(new Error('Zero dimension image'))
            }
          }
          img.onerror = () => {
            URL.revokeObjectURL(objectUrl)
            reject(new Error(`Failed to decode blob for ${src}`))
          }
          img.src = objectUrl
        })
      }
    }
  } catch {
    // Both attempts failed
  }

  throw new Error(`Failed to load ${src}`)
}

export function getCachedSongTheme(imageUrl?: string | null, seed?: string | null): SongTheme | null {
  if (!imageUrl && !seed) return null
  const key1 = `${imageUrl || ''}|${seed || ''}`
  const key2 = seed || ''
  const key3 = imageUrl || ''
  return themeCache.get(key1) || (key2 ? themeCache.get(key2) : null) || (key3 ? themeCache.get(key3) : null) || null
}

export async function extractSongTheme(imageUrl: string, seed: string): Promise<SongTheme> {
  if (typeof window === 'undefined') return fallbackTheme(seed)

  const cacheKey = `${imageUrl}|${seed}`
  const cached = getCachedSongTheme(imageUrl, seed)
  if (cached) return cached

  let loadedImg: HTMLImageElement | null = null

  // Candidate sources prioritized for zero-latency CORS resolution:
  // 1. Direct 150x150 thumbnail (loads in ~30ms directly from CDN with CORS)
  // 2. Direct full-res CDN URL
  // 3. Global CDN mirror (wsrv.nl)
  // 4. Same-origin proxy as last resort
  const candidates: string[] = []
  if (imageUrl) {
    const thumb = imageUrl.replace(/500x500/g, '150x150')
    candidates.push(thumb)
    if (imageUrl !== thumb) candidates.push(imageUrl)
    const proxyThumb = proxyArtworkUrl(thumb)
    if (proxyThumb && !candidates.includes(proxyThumb)) candidates.push(proxyThumb)
    const proxy = proxyArtworkUrl(imageUrl)
    if (proxy && !candidates.includes(proxy)) candidates.push(proxy)
    const mirror = mirrorArtworkUrl(imageUrl, '150x150')
    if (mirror && !candidates.includes(mirror)) candidates.push(mirror)
  }

  for (const candidate of candidates) {
    try {
      loadedImg = await tryLoadImage(candidate)
      if (loadedImg) break
    } catch {
      continue
    }
  }

  if (!loadedImg) {
    return fallbackTheme(seed)
  }

  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) {
      return fallbackTheme(seed)
    }

    const size = 48
    canvas.width = size
    canvas.height = size
    context.drawImage(loadedImg, 0, 0, size, size)

    const { data } = context.getImageData(0, 0, size, size)
    const buckets = new Map<
      number,
      { weight: number; r: number; g: number; b: number; h: number; s: number; l: number }
    >()

    let totalWeight = 0

    for (let i = 0; i < data.length; i += 16) {
      const alpha = data[i + 3]
      if (alpha < 120) continue

      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]

      const [h, s, l] = rgbToHsl(r, g, b)
      if (l < 0.1 || l > 0.92) continue

      // Weight vibrant, medium-lightness colors highest
      const score = Math.pow(s, 1.2) * (1 - Math.abs(l - 0.52) * 1.35) + 0.05
      if (score <= 0) continue

      totalWeight += score

      const bucketIdx = Math.floor(h / 20) // 18 hue sectors
      if (!buckets.has(bucketIdx)) {
        buckets.set(bucketIdx, { weight: 0, r: 0, g: 0, b: 0, h: 0, s: 0, l: 0 })
      }
      const bEntry = buckets.get(bucketIdx)!
      bEntry.weight += score
      bEntry.r += r * score
      bEntry.g += g * score
      bEntry.b += b * score
      bEntry.h += h * score
      bEntry.s += s * score
      bEntry.l += l * score
    }

    const sorted = Array.from(buckets.values()).sort((a, b) => b.weight - a.weight)
    if (!sorted.length || totalWeight === 0) {
      const fallback = fallbackTheme(seed)
      setInThemeCache(cacheKey, fallback)
      return fallback
    }

    const top = sorted[0]
    const dominantH = top.h / top.weight
    const dominantS = top.s / top.weight
    const dominantL = top.l / top.weight

    let secondaryH: number | undefined
    if (sorted.length > 1) {
      // Pick a secondary cluster only if it is harmonious with the dominant hue (within 40 degrees)
      const secondCandidate = sorted.find((b) => {
        const candidateH = b.h / b.weight
        const diff = Math.abs(candidateH - dominantH)
        const shortestDiff = Math.min(diff, 360 - diff)
        return shortestDiff >= 12 && shortestDiff <= 40
      })
      if (secondCandidate) {
        secondaryH = secondCandidate.h / secondCandidate.weight
      }
    }

    const theme = buildThemeFromHsl(dominantH, dominantS, dominantL, secondaryH)
    setInThemeCache(cacheKey, theme)
    if (seed) setInThemeCache(seed, theme)
    if (imageUrl) setInThemeCache(imageUrl, theme)
    return theme
  } catch {
    return fallbackTheme(seed)
  }
}

