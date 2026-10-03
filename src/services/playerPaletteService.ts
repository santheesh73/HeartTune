/**
 * HeartTune Dynamic Player Palette Service
 *
 * Extracts dominant, vibrant, and atmospheric color palettes from album artwork
 * to drive the ambient multi-layer aurora background.
 *
 * Handles:
 * - Color clustering & saturation/luminance balancing
 * - Monochrome & high-key/low-key artwork normalization
 * - Deep dark base generation ensuring player UI readability
 * - Stable in-memory caching to prevent redundant canvas operations
 * - Graceful fallback to HeartTune signature aurora palette
 */

function getSaavnProxyCandidate(url: string): string | null {
  if (url && (url.includes('c.saavncdn.com') || url.includes('saavn'))) {
    return `/api/artwork?v=5&url=${encodeURIComponent(url)}`
  }
  return null
}

function getSaavnMirrorCandidate(url: string): string | null {
  if (url && (url.includes('c.saavncdn.com') || url.includes('saavn'))) {
    try {
      const parsed = new URL(url)
      return `https://wsrv.nl/?url=${encodeURIComponent(`${parsed.host}${parsed.pathname}`)}&w=150&h=150&fit=cover&output=webp`
    } catch {
      return null
    }
  }
  return null
}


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
  contrastText: string   // '#ffffff'
}

export const DEFAULT_HEARTTUNE_PALETTE: PlayerPalette = {
  primary: 'rgb(24, 76, 170)',        // Deep navy blue
  secondary: 'rgb(6, 182, 212)',      // Cyan / sky
  accent: 'rgb(147, 51, 234)',        // Violet
  tertiary: 'rgb(236, 72, 153)',      // Subtle magenta
  darkBase: 'rgb(7, 9, 14)',          // Deep dark foundation
  ambientGlow: 'rgba(24, 76, 170, 0.65)',
  secondaryGlow: 'rgba(6, 182, 212, 0.55)',
  accentGlow: 'rgba(147, 51, 234, 0.58)',
  ribbonGlow: 'rgba(236, 72, 153, 0.42)',
  contrastText: '#ffffff',
}

const paletteCache = new Map<string, PlayerPalette>()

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
 */
export function generatePaletteFromHsl(
  h: number,
  s: number,
  l: number,
  secondaryH?: number,
  accentH?: number
): PlayerPalette {
  // Ensure saturation is lively without over-saturating into pure neon
  const primaryS = clamp(s * 1.15, 0.55, 0.92)
  // Ensure lightness remains controlled: bright enough to glow, dark enough for contrast
  const primaryL = clamp(l, 0.38, 0.52)

  const secH = secondaryH !== undefined ? secondaryH : (h + 38) % 360
  const secS = clamp(primaryS * 0.92, 0.50, 0.88)
  const secL = clamp(primaryL + 0.04, 0.40, 0.56)

  const accH = accentH !== undefined ? accentH : (h + 130) % 360
  const accS = clamp(primaryS * 1.10, 0.60, 0.96)
  const accL = clamp(primaryL + 0.02, 0.42, 0.58)

  const tertH = (secH + 45) % 360
  const tertS = clamp(primaryS * 0.85, 0.45, 0.85)
  const tertL = clamp(primaryL - 0.04, 0.35, 0.48)

  // Critical requirement: Dark Base must be deep black/near-black with a very subtle tint
  // of the primary color, never washed out or bright
  const [darkR, darkG, darkB] = hslToRgb(h, primaryS * 0.35, 0.045)

  const [primR, primG, primB] = hslToRgb(h, primaryS, primaryL)
  const [secR, secG, secB] = hslToRgb(secH, secS, secL)
  const [accR, accG, accB] = hslToRgb(accH, accS, accL)
  const [tertR, tertG, tertB] = hslToRgb(tertH, tertS, tertL)

  return {
    primary: toRgbString(primR, primG, primB),
    secondary: toRgbString(secR, secG, secB),
    accent: toRgbString(accR, accG, accB),
    tertiary: toRgbString(tertR, tertG, tertB),
    darkBase: toRgbString(darkR, darkG, darkB),
    ambientGlow: toRgbaString(primR, primG, primB, 0.65),
    secondaryGlow: toRgbaString(secR, secG, secB, 0.55),
    accentGlow: toRgbaString(accR, accG, accB, 0.58),
    ribbonGlow: toRgbaString(tertR, tertG, tertB, 0.42),
    contrastText: '#ffffff',
  }
}

/**
 * Generates a sleek, modern tinted palette for monochrome, black & white, or low-saturation artwork
 */
export function generateMonochromePalette(averageL = 0.5): PlayerPalette {
  // Instead of flat muddy gray, use cool slate charcoal with muted sapphire/violet accents
  const darkBase = 'rgb(8, 10, 14)'
  if (averageL > 0.6) {
    // Light monochrome artwork -> deep charcoal with ice-blue and pearl-indigo glows
    return {
      primary: 'rgb(71, 85, 105)',       // Slate
      secondary: 'rgb(56, 189, 248)',     // Ice cyan accent
      accent: 'rgb(129, 140, 248)',      // Indigo mist
      tertiary: 'rgb(100, 116, 139)',     // Cool graphite
      darkBase,
      ambientGlow: 'rgba(71, 85, 105, 0.35)',
      secondaryGlow: 'rgba(56, 189, 248, 0.22)',
      accentGlow: 'rgba(129, 140, 248, 0.25)',
      ribbonGlow: 'rgba(100, 116, 139, 0.18)',
      contrastText: '#ffffff',
    }
  }

  // Dark monochrome artwork -> deep obsidian with steel blue and muted violet glows
  return {
    primary: 'rgb(51, 65, 85)',         // Deep slate
    secondary: 'rgb(99, 102, 241)',      // Saturated indigo glow
    accent: 'rgb(139, 92, 246)',        // Violet spark
    tertiary: 'rgb(59, 130, 246)',      // Subtle royal blue
    darkBase,
    ambientGlow: 'rgba(51, 65, 85, 0.35)',
    secondaryGlow: 'rgba(99, 102, 241, 0.24)',
    accentGlow: 'rgba(139, 92, 246, 0.26)',
    ribbonGlow: 'rgba(59, 130, 246, 0.18)',
    contrastText: '#ffffff',
  }
}

/**
 * Creates a deterministic, elegant fallback palette from a song ID or title seed.
 */
export function generateFallbackPalette(seed: string): PlayerPalette {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash)
  }

  const h = Math.abs(hash % 360)
  const s = 0.72
  const l = 0.46
  return generatePaletteFromHsl(h, s, l, (h + 36) % 360, (h + 125) % 360)
}

/**
 * Analyzes raw canvas pixel data to extract vibrant representative color clusters.
 */
export function analyzeImagePixels(data: Uint8ClampedArray): PlayerPalette {
  const buckets = new Map<
    number,
    { weight: number; r: number; g: number; b: number; h: number; s: number; l: number }
  >()

  let totalWeight = 0
  let totalSaturation = 0
  let totalLuminance = 0
  let validPixelCount = 0

  // Sample every 4th pixel (step of 16 bytes: 4 bytes/pixel * 4) for high performance
  for (let i = 0; i < data.length; i += 16) {
    const alpha = data[i + 3]
    if (alpha < 120) continue

    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]

    const [h, s, l] = rgbToHsl(r, g, b)
    totalSaturation += s
    totalLuminance += l
    validPixelCount += 1

    // Exclude near-black pixels that offer no color information
    if (l < 0.08) continue
    // Exclude near-white pixels that would cause glare
    if (l > 0.90 && s < 0.25) continue

    // Weight saturated colors highest, with peak preference around mid-lightness (0.45 - 0.60)
    const weight = Math.pow(s, 1.25) * (1 - Math.abs(l - 0.50) * 1.30) + 0.05
    if (weight <= 0) continue

    totalWeight += weight

    const bucketIdx = Math.floor(h / 20) // 18 hue sectors across 360 degrees
    if (!buckets.has(bucketIdx)) {
      buckets.set(bucketIdx, { weight: 0, r: 0, g: 0, b: 0, h: 0, s: 0, l: 0 })
    }

    const entry = buckets.get(bucketIdx)!
    entry.weight += weight
    entry.r += r * weight
    entry.g += g * weight
    entry.b += b * weight
    entry.h += h * weight
    entry.s += s * weight
    entry.l += l * weight
  }

  // Handle monochrome / near-grayscale images
  if (validPixelCount > 0) {
    const avgSaturation = totalSaturation / validPixelCount
    const avgLuminance = totalLuminance / validPixelCount
    if (avgSaturation < 0.10) {
      return generateMonochromePalette(avgLuminance)
    }
  }

  const sorted = Array.from(buckets.values()).sort((a, b) => b.weight - a.weight)
  if (!sorted.length || totalWeight === 0) {
    return DEFAULT_HEARTTUNE_PALETTE
  }

  const top = sorted[0]
  const dominantH = top.h / top.weight
  const dominantS = top.s / top.weight
  const dominantL = top.l / top.weight

  // Find a visually distinct secondary hue (at least 35° separation)
  let secondaryH: number | undefined
  if (sorted.length > 1) {
    const candidate = sorted.find(
      (b) => Math.abs((b.h / b.weight) - dominantH) >= 35 && Math.abs((b.h / b.weight) - dominantH) <= 325
    )
    if (candidate) {
      secondaryH = candidate.h / candidate.weight
    }
  }

  // Find a distinct accent hue
  let accentH: number | undefined
  if (sorted.length > 2 && secondaryH !== undefined) {
    const candidate = sorted.find(
      (b) => {
        const curH = b.h / b.weight
        return Math.abs(curH - dominantH) >= 30 && Math.abs(curH - secondaryH!) >= 30
      }
    )
    if (candidate) {
      accentH = candidate.h / candidate.weight
    }
  }

  return generatePaletteFromHsl(dominantH, dominantS, dominantL, secondaryH, accentH)
}

async function tryLoadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load ${src}`))
    img.src = src
  })
}

/**
 * Extracts a dynamic player palette from the given album artwork URL.
 * Checks the in-memory cache first, downsamples the image onto a 48x48 canvas,
 * and falls back gracefully on load errors.
 */
export async function extractArtworkPalette(
  artworkUrl?: string | null,
  songSeed?: string | null
): Promise<PlayerPalette> {
  const seed = songSeed || 'hearttune-seed'
  if (!artworkUrl) {
    return generateFallbackPalette(seed)
  }

  const cacheKey = `${artworkUrl}|${seed}`
  const cached = paletteCache.get(cacheKey)
  if (cached) {
    return cached
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return generateFallbackPalette(seed)
  }

  // Candidate URLs in order of preference (same-origin proxy first, then wsrv mirror, then direct)
  const candidates: string[] = []
  const proxy = getSaavnProxyCandidate(artworkUrl)
  if (proxy && proxy !== artworkUrl) {
    candidates.push(proxy)
  }
  const mirror = getSaavnMirrorCandidate(artworkUrl)
  if (mirror && mirror !== artworkUrl) {
    candidates.push(mirror)
  }
  candidates.push(artworkUrl)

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

      paletteCache.set(cacheKey, palette)
      return palette
    } catch {
      // If canvas gets tainted or image fails to load, gracefully proceed to next candidate
      continue
    }
  }

  const fallback = generateFallbackPalette(seed)
  paletteCache.set(cacheKey, fallback)
  return fallback
}

/**
 * Returns a cached palette if available, or null.
 */
export function getCachedPalette(artworkUrl?: string | null, songSeed?: string | null): PlayerPalette | null {
  if (!artworkUrl) return null
  const cacheKey = `${artworkUrl}|${songSeed || 'hearttune-seed'}`
  return paletteCache.get(cacheKey) || null
}

/**
 * Clears the palette cache (useful in tests or when freeing memory).
 */
export function clearPaletteCache(): void {
  paletteCache.clear()
}
