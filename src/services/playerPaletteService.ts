/**
 * HeartTune Dynamic Player Palette Service
 *
 * Extracts dominant, vibrant, and atmospheric color palettes from album artwork
 * to drive the ambient multi-layer aurora background.
 *
 * Fully adheres to:
 * - Direct 1:1 pairing with current track and artwork
 * - CORS-safe multi-candidate extraction (fetch blob -> canvas without taint)
 * - Filtering out black backgrounds and extreme whites
 * - Detecting small chromatic areas on dark covers
 * - Stable dual-keyed caching (trackId + artworkUrl)
 * - Deterministic, graceful fallbacks for missing/placeholder artwork
 */

export interface PlayerPalette {
  primary: string        // CSS RGB string, e.g. "rgb(30, 64, 175)"
  secondary: string      // CSS RGB string, e.g. "rgb(6, 182, 212)"
  accent: string         // CSS RGB string, e.g. "rgb(147, 51, 234)"
  tertiary: string       // CSS RGB string, e.g. "rgb(236, 72, 153)"
  darkBase: string       // Deep dark foundation RGB string, e.g. "rgb(7, 9, 14)"
  ambientGlow: string    // CSS RGBA string for primary glow
  secondaryGlow: string  // CSS RGBA string for secondary glow
  accentGlow: string     // CSS RGBA string for accent glow
  ribbonGlow: string     // CSS RGBA string for ambient ribbon glow
  primaryCrest?: string  // Bright luminous crest highlight RGB
  secondaryCrest?: string // Bright luminous crest highlight RGB
  accentCrest?: string   // Bright luminous crest highlight RGB
  tertiaryCrest?: string // Bright luminous crest highlight RGB
  contrastText: string   // '#ffffff'
}

export const DEFAULT_HEARTTUNE_PALETTE: PlayerPalette = {
  primary: 'rgb(225, 29, 72)',
  secondary: 'rgb(244, 63, 94)',
  accent: 'rgb(225, 29, 72)',
  tertiary: 'rgb(244, 114, 182)',
  darkBase: 'rgb(14, 8, 11)',
  ambientGlow: 'rgba(225, 29, 72, 0.45)',
  secondaryGlow: 'rgba(244, 63, 94, 0.35)',
  accentGlow: 'rgba(225, 29, 72, 0.42)',
  ribbonGlow: 'rgba(225, 29, 72, 0.25)',
  primaryCrest: 'rgb(255, 68, 108)',
  secondaryCrest: 'rgb(251, 113, 133)',
  accentCrest: 'rgb(255, 68, 108)',
  tertiaryCrest: 'rgb(253, 164, 175)',
  contrastText: '#ffffff',
}

const paletteCache = new Map<string, PlayerPalette>()
const MAX_PALETTE_CACHE = 150

function setInPaletteCache(key: string, palette: PlayerPalette) {
  if (paletteCache.size >= MAX_PALETTE_CACHE) {
    const oldestKey = paletteCache.keys().next().value
    if (oldestKey) paletteCache.delete(oldestKey)
  }
  paletteCache.set(key, palette)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const normR = r / 255
  const normG = g / 255
  const normB = b / 255
  const max = Math.max(normR, normG, normB)
  const min = Math.min(normR, normG, normB)
  let h = 0
  let s = 0
  const l = (max + min) / 2

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case normR:
        h = (normG - normB) / d + (normG < normB ? 6 : 0)
        break
      case normG:
        h = (normB - normR) / d + 2
        break
      case normB:
        h = (normR - normG) / d + 4
        break
    }
    h /= 6
  }

  return [h * 360, s, l]
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const normH = ((h % 360) + 360) % 360
  const normS = clamp(s, 0, 1)
  const normL = clamp(l, 0, 1)

  const c = (1 - Math.abs(2 * normL - 1)) * normS
  const x = c * (1 - Math.abs(((normH / 60) % 2) - 1))
  const m = normL - c / 2
  let r: number
  let g: number
  let b: number

  if (normH < 60) {
    r = c; g = x; b = 0
  } else if (normH < 120) {
    r = x; g = c; b = 0
  } else if (normH < 180) {
    r = 0; g = c; b = x
  } else if (normH < 240) {
    r = 0; g = x; b = c
  } else if (normH < 300) {
    r = x; g = 0; b = c
  } else {
    r = c; g = 0; b = x
  }

  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ]
}

export function toRgbString(r: number, g: number, b: number): string {
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`
}

export function toRgbaString(r: number, g: number, b: number, a: number): string {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a})`
}

/**
 * Generates an atmospheric, dark-grounded player palette from base HSL color coordinates.
 * Adjusts lightness intelligently by hue so warm tones (peach, amber, gold) glow vibrantly
 * without turning into muddy brown, while cool tones (cyan, blue, violet) remain rich and deep.
 */
export function generatePaletteFromHsl(
  h: number,
  s: number,
  l: number,
  secondaryH?: number,
  accentH?: number
): PlayerPalette {
  // Hue-aware lightness helper to avoid muddy browns for warm hues (18° - 68°)
  const getOptimalLightness = (hue: number, baseL: number): number => {
    const normalizedH = ((hue % 360) + 360) % 360
    if (normalizedH >= 18 && normalizedH <= 68) {
      // Warm amber/peach/gold: maintain high luminosity (0.54 - 0.65) to eliminate muddy brown smudges
      return clamp(Math.max(baseL, 0.54), 0.54, 0.65)
    }
    if (normalizedH > 68 && normalizedH <= 160) {
      // Emerald / lime / green: 0.42 - 0.55
      return clamp(baseL, 0.42, 0.55)
    }
    // Cyan, blue, violet, magenta: 0.40 - 0.54
    return clamp(baseL, 0.40, 0.54)
  }

  // Ensure saturation is lively without over-saturating into pure neon
  const primaryS = clamp(s * 1.15, 0.55, 0.92)
  const primaryL = getOptimalLightness(h, l)

  const secH = secondaryH !== undefined ? secondaryH : (h + 38) % 360
  const secS = clamp(primaryS * 0.92, 0.50, 0.88)
  const secL = getOptimalLightness(secH, primaryL + 0.04)

  // Accent hue: harmonious analogous vibrant tone matching the song card's dominant color
  const accH = accentH !== undefined ? accentH : (h + 8) % 360
  const accS = clamp(primaryS * 1.10, 0.60, 0.96)
  const accL = getOptimalLightness(accH, primaryL + 0.02)

  const tertH = (secH + 45) % 360
  const tertS = clamp(primaryS * 0.85, 0.45, 0.85)
  const tertL = getOptimalLightness(tertH, primaryL - 0.04)

  // Critical requirement: Dark Base must be deep black/near-black with a very subtle tint
  // of the primary color, never washed out or bright (luminance < 0.10)
  const [darkR, darkG, darkB] = hslToRgb(h, primaryS * 0.35, 0.045)

  const [primR, primG, primB] = hslToRgb(h, primaryS, primaryL)
  const [secR, secG, secB] = hslToRgb(secH, secS, secL)
  const [accR, accG, accB] = hslToRgb(accH, accS, accL)
  const [tertR, tertG, tertB] = hslToRgb(tertH, tertS, tertL)

  // Bright, radiant crest highlight colors for crisp glowing wave contours
  const [primCrestR, primCrestG, primCrestB] = hslToRgb(h, clamp(primaryS * 0.85, 0.4, 0.8), Math.min(primaryL + 0.22, 0.84))
  const [secCrestR, secCrestG, secCrestB] = hslToRgb(secH, clamp(secS * 0.85, 0.4, 0.8), Math.min(secL + 0.22, 0.84))
  const [accCrestR, accCrestG, accCrestB] = hslToRgb(accH, clamp(accS * 0.85, 0.4, 0.8), Math.min(accL + 0.22, 0.84))
  const [tertCrestR, tertCrestG, tertCrestB] = hslToRgb(tertH, clamp(tertS * 0.85, 0.4, 0.8), Math.min(tertL + 0.20, 0.80))

  return {
    primary: toRgbString(primR, primG, primB),
    secondary: toRgbString(secR, secG, secB),
    accent: toRgbString(accR, accG, accB),
    tertiary: toRgbString(tertR, tertG, tertB),
    darkBase: toRgbString(darkR, darkG, darkB),
    ambientGlow: toRgbaString(primR, primG, primB, 0.70),
    secondaryGlow: toRgbaString(secR, secG, secB, 0.60),
    accentGlow: toRgbaString(accR, accG, accB, 0.65),
    ribbonGlow: toRgbaString(tertR, tertG, tertB, 0.48),
    primaryCrest: toRgbString(primCrestR, primCrestG, primCrestB),
    secondaryCrest: toRgbString(secCrestR, secCrestG, secCrestB),
    accentCrest: toRgbString(accCrestR, accCrestG, accCrestB),
    tertiaryCrest: toRgbString(tertCrestR, tertCrestG, tertCrestB),
    contrastText: '#ffffff',
  }
}

/**
 * Generates an elegant, modern monochrome palette for grayscale artwork.
 */
export function generateMonochromePalette(averageL = 0.5): PlayerPalette {
  const darkBase = 'rgb(8, 10, 14)'
  if (averageL > 0.6) {
    return {
      primary: 'rgb(71, 85, 105)',       // Slate
      secondary: 'rgb(56, 189, 248)',     // Ice cyan accent
      accent: 'rgb(129, 140, 248)',      // Indigo mist
      tertiary: 'rgb(100, 116, 139)',     // Cool graphite
      darkBase,
      ambientGlow: 'rgba(71, 85, 105, 0.40)',
      secondaryGlow: 'rgba(56, 189, 248, 0.28)',
      accentGlow: 'rgba(129, 140, 248, 0.30)',
      ribbonGlow: 'rgba(100, 116, 139, 0.22)',
      primaryCrest: 'rgb(148, 163, 184)',
      secondaryCrest: 'rgb(125, 211, 252)',
      accentCrest: 'rgb(199, 210, 254)',
      tertiaryCrest: 'rgb(148, 163, 184)',
      contrastText: '#ffffff',
    }
  }

  return {
    primary: 'rgb(51, 65, 85)',         // Deep slate
    secondary: 'rgb(99, 102, 241)',      // Saturated indigo glow
    accent: 'rgb(139, 92, 246)',        // Violet spark
    tertiary: 'rgb(59, 130, 246)',      // Subtle royal blue
    darkBase,
    ambientGlow: 'rgba(51, 65, 85, 0.40)',
    secondaryGlow: 'rgba(99, 102, 241, 0.30)',
    accentGlow: 'rgba(139, 92, 246, 0.32)',
    ribbonGlow: 'rgba(59, 130, 246, 0.24)',
    primaryCrest: 'rgb(100, 116, 139)',
    secondaryCrest: 'rgb(165, 180, 252)',
    accentCrest: 'rgb(196, 181, 253)',
    tertiaryCrest: 'rgb(147, 197, 253)',
    contrastText: '#ffffff',
  }
}

/**
 * Creates a deterministic, elegant fallback palette from a song ID or title seed.
 */
export function generateFallbackPalette(_seed?: string): PlayerPalette {
  void _seed
  return DEFAULT_HEARTTUNE_PALETTE
}

/**
 * Checks if a given artwork URL is a placeholder or default icon.
 */
export function isPlaceholderArtwork(url?: string | null): boolean {
  if (!url) return true
  const lower = url.toLowerCase().trim()
  return (
    lower === '' ||
    lower.includes('default-album') ||
    lower.includes('placeholder') ||
    lower.includes('icon-192') ||
    lower.includes('icon-512') ||
    lower.startsWith('data:image/svg')
  )
}

/**
 * Analyzes raw canvas pixel data to extract vibrant representative color clusters.
 *
 * Critical requirements implemented:
 * - Excludes near-black pixels from polluting saturation (black album covers won't falsely trigger monochrome)
 * - Excludes glare/pure-white areas
 * - Extracts distinct dominant, secondary, and accent colors
 * - Supports small chromatic subjects against dark backgrounds
 */
export function analyzeImagePixels(data: Uint8ClampedArray): PlayerPalette {
  const buckets = new Map<
    number,
    { weight: number; r: number; g: number; b: number; h: number; s: number; l: number; count: number }
  >()

  let chromaticPixelCount = 0
  let totalLuminance = 0
  let totalPixelsSampled = 0

  // 4 bytes per pixel (R, G, B, A). Step of 8 bytes = sample every 2nd pixel (~1152 pixels on 48x48)
  for (let i = 0; i < data.length; i += 8) {
    const a = data[i + 3]
    if (a < 120) continue

    totalPixelsSampled++
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]

    const [h, s, l] = rgbToHsl(r, g, b)
    totalLuminance += l

    // Filter out dark/near-black pixels: DO NOT let black album backgrounds pollute saturation!
    if (l < 0.12) continue

    // Filter out pure white or glare pixels
    if (l > 0.90 && s < 0.20) continue

    // Filter out muddy low-saturation grays
    if (s < 0.15) continue

    chromaticPixelCount++

    // Reward vibrant, saturated pixels with preference near mid-lightness (0.40 - 0.65)
    const weight = Math.pow(s, 1.25) * (1 - Math.abs(l - 0.52) * 1.15) + 0.10
    if (weight <= 0) continue

    // Partition into 24 hue sectors (each 15 degrees)
    const bucketIdx = Math.floor(h / 15)
    if (!buckets.has(bucketIdx)) {
      buckets.set(bucketIdx, { weight: 0, r: 0, g: 0, b: 0, h: 0, s: 0, l: 0, count: 0 })
    }

    const entry = buckets.get(bucketIdx)!
    entry.weight += weight
    entry.r += r * weight
    entry.g += g * weight
    entry.b += b * weight
    entry.h += h * weight
    entry.s += s * weight
    entry.l += l * weight
    entry.count++
  }

  // If artwork has virtually no chromatic colors (less than 15 chromatic pixels sampled)
  if (chromaticPixelCount < 15) {
    const avgL = totalPixelsSampled > 0 ? totalLuminance / totalPixelsSampled : 0.5
    return generateMonochromePalette(avgL)
  }

  const sorted = Array.from(buckets.values()).sort((a, b) => b.weight - a.weight)
  if (!sorted.length) {
    return DEFAULT_HEARTTUNE_PALETTE
  }

  const top = sorted[0]
  const dominantH = top.h / top.weight
  const dominantS = top.s / top.weight
  const dominantL = top.l / top.weight

  // Find a visually distinct secondary hue (at least 32 degrees circular separation)
  let secondaryH: number | undefined
  const distinctSecondary = sorted.find((b) => {
    const curH = b.h / b.weight
    const diff = Math.abs(curH - dominantH)
    const circularDiff = Math.min(diff, 360 - diff)
    return circularDiff >= 32
  })
  if (distinctSecondary) {
    secondaryH = distinctSecondary.h / distinctSecondary.weight
  }

  // Find a distinct accent hue with genuine presence that stays within the song card's harmonious color family
  let accentH: number | undefined
  if (secondaryH !== undefined) {
    const secH = secondaryH
    const distinctAccent = sorted.find((b) => {
      const curH = b.h / b.weight
      const diff1 = Math.min(Math.abs(curH - dominantH), 360 - Math.abs(curH - dominantH))
      const diff2 = Math.min(Math.abs(curH - secH), 360 - Math.abs(curH - secH))
      // Only select if it is harmonious with the song card's dominant color family (within 36 degrees)
      return diff1 >= 8 && diff1 <= 36 && diff2 >= 8 && b.weight >= top.weight * 0.15
    })
    if (distinctAccent) {
      accentH = distinctAccent.h / distinctAccent.weight
    }
  }

  return generatePaletteFromHsl(dominantH, dominantS, dominantL, secondaryH, accentH)
}

/**
 * Candidate URLs for loading artwork with CORS preservation.
 */
function getCandidateArtworkUrls(artworkUrl: string): string[] {
  const list: string[] = []
  if (!artworkUrl) return list

  // Candidate 1: Resized direct thumbnail (150x150 is ultra-fast ~30ms and has Access-Control-Allow-Origin: *)
  if (artworkUrl.includes('500x500')) {
    list.push(artworkUrl.replace(/500x500/g, '150x150'))
  }

  // Candidate 2: Direct URL
  list.push(artworkUrl)

  // Candidate 3: Cloudflare wsrv mirror
  if (artworkUrl.startsWith('http')) {
    try {
      const parsed = new URL(artworkUrl)
      list.push(`https://wsrv.nl/?url=${encodeURIComponent(`${parsed.host}${parsed.pathname}`)}&w=150&h=150&fit=cover&output=webp`)
    } catch {
      // Ignore URL parse error
    }
  }

  // Candidate 4: Same-origin proxy as last resort
  if (artworkUrl.includes('c.saavncdn.com') || artworkUrl.includes('saavn')) {
    list.push(`/api/artwork?v=5&url=${encodeURIComponent(artworkUrl)}`)
  }

  return Array.from(new Set(list))
}

/**
 * Loads an image via fetch blob or HTMLImageElement ensuring CORS canvas safety.
 */
async function tryLoadImage(src: string): Promise<HTMLImageElement> {
  if (!src) throw new Error('Empty image src')

  // Fast path 1: Check if the browser already decoded this image (e.g. from <img> on page), resolve instantly in 0ms!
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
          testCtx.getImageData(0, 0, 1, 1)
          return match
        }
      } catch {
        // Tainted canvas, fallback to blob fetch
      }
    }
  }

  // Fast path 2: Standard crossOrigin HTMLImageElement with 8s timeout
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
        reject(new Error(`Failed to load ${src}`))
      }
      img.src = src
      if (img.complete && img.naturalWidth > 0) {
        clearTimeout(timer)
        resolve(img)
      }
    })
    return imgResult
  } catch {
    // Proceed to blob fetch
  }

  // Fast path 3: Try fetch + blob URL (completely prevents canvas tainting)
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
    // If fetch failed
  }

  throw new Error(`Failed to load ${src}`)
}

/**
 * Stable cache key bound to both track ID and artwork URL.
 */
export function getStablePaletteKey(keyA?: string | null, keyB?: string | null): string {
  const a = (keyA || '').trim()
  const b = (keyB || '').trim()
  if (!a && !b) return 'hearttune::default'
  return `${a}::${b}`
}

/**
 * Extracts a dynamic player palette from the given album artwork URL.
 * Checks the in-memory cache first, downsamples the image onto a 48x48 canvas,
 * and falls back gracefully on load errors.
 */
export async function extractArtworkPalette(
  artworkUrl?: string | null,
  songIdOrSeed?: string | null,
  songTitle?: string | null
): Promise<PlayerPalette> {
  const songId = songIdOrSeed || 'hearttune-seed'
  const seed = `${songId}-${songTitle || ''}`

  if (!artworkUrl || isPlaceholderArtwork(artworkUrl)) {
    return generateFallbackPalette(seed)
  }

  // Check cache with both key variations for maximum compatibility
  const stableKey = getStablePaletteKey(songId, artworkUrl)
  const legacyKey = `${artworkUrl}|${songId}`
  const cached = paletteCache.get(stableKey) || paletteCache.get(legacyKey)
  if (cached) {
    return cached
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return generateFallbackPalette(seed)
  }

  const candidates = getCandidateArtworkUrls(artworkUrl)

  for (const candidate of candidates) {
    try {
      const loadedImg = await tryLoadImage(candidate)
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) continue

      const size = 48 // 48x48 provides fast analysis (~2304 pixels) with rich color fidelity
      canvas.width = size
      canvas.height = size
      context.drawImage(loadedImg, 0, 0, size, size)

      const imageData = context.getImageData(0, 0, size, size)
      const palette = analyzeImagePixels(imageData.data)

      setInPaletteCache(stableKey, palette)
      setInPaletteCache(legacyKey, palette)
      return palette
    } catch {
      // If canvas gets tainted or image fails to load, gracefully proceed to next candidate
      continue
    }
  }

  return generateFallbackPalette(seed)
}

/**
 * Returns a cached palette if available, or null.
 * Supports both (songId, artworkUrl) and legacy (artworkUrl, songSeed).
 */
export function getCachedPalette(keyA?: string | null, keyB?: string | null): PlayerPalette | null {
  if (!keyA && !keyB) return null
  const stableKey = getStablePaletteKey(keyA, keyB)
  const legacyKey = `${keyA || ''}|${keyB || ''}`
  return paletteCache.get(stableKey) || paletteCache.get(legacyKey) || null
}

/**
 * Clears the palette cache (useful in tests or when freeing memory).
 */
export function clearPaletteCache(): void {
  paletteCache.clear()
}
