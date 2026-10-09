import {
  extractArtworkPalette,
  DEFAULT_HEARTTUNE_PALETTE,
  type PlayerPalette,
} from '../playerPaletteService'

/**
 * Parses CSS RGB string "rgb(r, g, b)" into [r, g, b] numbers
 */
export function parseRgb(colorStr: string): [number, number, number] {
  if (!colorStr) return [24, 76, 170]
  if (colorStr.startsWith('#')) {
    const hex = colorStr.slice(1)
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
      ]
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ]
    }
  }
  const match = colorStr.match(/\d+/g)
  if (!match || match.length < 3) return [24, 76, 170]
  return [parseInt(match[0], 10), parseInt(match[1], 10), parseInt(match[2], 10)]
}

/**
 * Formats [r, g, b] numbers into CSS RGB string "rgb(r, g, b)"
 */
export function formatRgb(r: number, g: number, b: number): string {
  return `rgb(${Math.round(Math.max(0, Math.min(255, r)))}, ${Math.round(Math.max(0, Math.min(255, g)))}, ${Math.round(Math.max(0, Math.min(255, b)))})`
}

/**
 * Formats [r, g, b] numbers and alpha into CSS RGBA string "rgba(r, g, b, a)"
 */
export function formatRgba(r: number, g: number, b: number, alpha: number): string {
  return `rgba(${Math.round(Math.max(0, Math.min(255, r)))}, ${Math.round(Math.max(0, Math.min(255, g)))}, ${Math.round(Math.max(0, Math.min(255, b)))}, ${alpha.toFixed(2)})`
}

/**
 * Calculates relative luminance according to WCAG 2.1 definitions
 */
export function getLuminance(r: number, g: number, b: number): number {
  const a = [r, g, b].map((v) => {
    v /= 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
  return a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722
}

/**
 * Calculates contrast ratio between two colors according to WCAG 2.1 definitions
 */
export function calculateContrastRatio(color1: string, color2: string): number {
  const [r1, g1, b1] = parseRgb(color1)
  const [r2, g2, b2] = parseRgb(color2)
  const l1 = getLuminance(r1, g1, b1)
  const l2 = getLuminance(r2, g2, b2)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

/**
 * Computes WCAG-compliant high-contrast text color ('#ffffff' or '#0b0f19')
 */
export function getAccessibleTextColor(bgColor: string): string {
  const [r, g, b] = parseRgb(bgColor)
  const lum = getLuminance(r, g, b)
  return lum > 0.4 ? '#0b0f19' : '#ffffff'
}

/**
 * Interpolates smoothly between two RGB strings with perceptual gamma correction
 */
export function interpolateRgb(fromRgb: string, toRgb: string, t: number): string {
  const [r1, g1, b1] = parseRgb(fromRgb)
  const [r2, g2, b2] = parseRgb(toRgb)

  // Perceptual quadratic interpolation avoids dark intermediate grey tones
  const r = Math.sqrt((1 - t) * (r1 * r1) + t * (r2 * r2))
  const g = Math.sqrt((1 - t) * (g1 * g1) + t * (g2 * g2))
  const b = Math.sqrt((1 - t) * (b1 * b1) + t * (b2 * b2))

  return formatRgb(r, g, b)
}

/**
 * Interpolates smoothly between two complete PlayerPalettes
 */
export function interpolatePalette(
  from: PlayerPalette,
  to: PlayerPalette,
  progress: number
): PlayerPalette {
  const t = Math.max(0, Math.min(1, progress))

  const primary = interpolateRgb(from.primary, to.primary, t)
  const secondary = interpolateRgb(from.secondary, to.secondary, t)
  const accent = interpolateRgb(from.accent, to.accent, t)
  const tertiary = interpolateRgb(from.tertiary, to.tertiary, t)
  const darkBase = interpolateRgb(from.darkBase, to.darkBase, t)

  const [pr, pg, pb] = parseRgb(primary)
  const [sr, sg, sb] = parseRgb(secondary)
  const [ar, ag, ab] = parseRgb(accent)

  return {
    primary,
    secondary,
    accent,
    tertiary,
    darkBase,
    ambientGlow: formatRgba(pr, pg, pb, 0.65),
    secondaryGlow: formatRgba(sr, sg, sb, 0.55),
    accentGlow: formatRgba(ar, ag, ab, 0.60),
    ribbonGlow: formatRgba(ar, ag, ab, 0.45),
    primaryCrest: interpolateRgb(
      from.primaryCrest || from.primary,
      to.primaryCrest || to.primary,
      t
    ),
    secondaryCrest: interpolateRgb(
      from.secondaryCrest || from.secondary,
      to.secondaryCrest || to.secondary,
      t
    ),
    contrastText: getAccessibleTextColor(darkBase),
  }
}

class EnvironmentEngine {
  private currentPalette: PlayerPalette = DEFAULT_HEARTTUNE_PALETTE
  private targetPalette: PlayerPalette = DEFAULT_HEARTTUNE_PALETTE
  private animationFrameId: number | null = null
  private transitionStartTime = 0
  private transitionDuration = 750 // 750ms musical morphing duration (500-1200ms target)
  private currentTransitionId = 0
  private listeners = new Set<(palette: PlayerPalette) => void>()

  getCurrentPalette(): PlayerPalette {
    return this.currentPalette
  }

  subscribe(listener: (palette: PlayerPalette) => void) {
    this.listeners.add(listener)
    listener(this.currentPalette)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify() {
    for (const listener of this.listeners) {
      try {
        listener(this.currentPalette)
      } catch {
        // Safe catch
      }
    }
  }

  /**
   * Triggers a smooth morphing transition to a new song's palette
   */
  async transitionToArtwork(artworkUrl: string, trackId: string): Promise<PlayerPalette> {
    const transitionId = ++this.currentTransitionId
    const nextPalette = await extractArtworkPalette(artworkUrl, trackId)

    // Stale check: if another track transition was requested while extracting palette, drop stale result
    if (transitionId !== this.currentTransitionId) {
      return this.currentPalette
    }

    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId)
    }

    const startPalette = { ...this.currentPalette }
    this.targetPalette = nextPalette
    this.transitionStartTime = performance.now()

    const step = (now: number) => {
      if (transitionId !== this.currentTransitionId) {
        return
      }

      const elapsed = now - this.transitionStartTime
      const progress = Math.min(1, elapsed / this.transitionDuration)

      // Cubic ease-in-out curve
      const eased =
        progress < 0.5
          ? 4 * progress * progress * progress
          : 1 - Math.pow(-2 * progress + 2, 3) / 2

      this.currentPalette = interpolatePalette(startPalette, this.targetPalette, eased)
      this.notify()

      if (progress < 1) {
        this.animationFrameId = requestAnimationFrame(step)
      } else {
        this.currentPalette = this.targetPalette
        this.notify()
        this.animationFrameId = null
      }
    }

    this.animationFrameId = requestAnimationFrame(step)
    return nextPalette
  }
}

export const environmentEngine = new EnvironmentEngine()
