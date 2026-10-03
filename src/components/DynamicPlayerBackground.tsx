'use client'

import React, { useEffect, useState, useRef, useMemo } from 'react'
import type { Song } from '../types'
import { getArtworkUrl } from '../lib/utils/artwork'
import {
  extractArtworkPalette,
  getCachedPalette,
  DEFAULT_HEARTTUNE_PALETTE,
  type PlayerPalette,
} from '../services/playerPaletteService'

interface DynamicPlayerBackgroundProps {
  song?: Song | null
  artworkUrl?: string
  className?: string
}

interface RgbColor {
  r: number
  g: number
  b: number
}

function parseRgb(colorStr?: string, fallback: [number, number, number] = [24, 76, 170]): RgbColor {
  if (!colorStr) return { r: fallback[0], g: fallback[1], b: fallback[2] }
  const match = colorStr.match(/\d+/g)
  if (!match || match.length < 3) return { r: fallback[0], g: fallback[1], b: fallback[2] }
  return { r: Number(match[0]), g: Number(match[1]), b: Number(match[2]) }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/**
 * DynamicPlayerBackground
 *
 * Implements a true, continuous, organic FLOWING WAVE / AURORA background
 * for the Hearttune Now Playing player.
 *
 * Visual & Architectural Highlights:
 * 1. Living, Deforming Wave Field:
 *    Instead of static translating blobs, the background renders 4 broad, overlapping,
 *    mathematically deforming wave fields via hardware-accelerated 2D canvas.
 *    Each wave continuously alters its curvature, crest heights, and fluid undulations
 *    using compound harmonics.
 * 2. Unbroken Screen-Wide Wave Mass:
 *    The waves span continuously from beyond the left edge of the viewport to beyond
 *    the right edge, eliminating isolated circles or blurry patches.
 * 3. Luminous Wave Crests & Silky Light Curtains:
 *    Each wave field features a glowing, radiant crest highlight stroke and a translucent,
 *    feathered curtain that flows down through the dark cinematic canvas.
 * 4. Continuous Motion Across Track Changes:
 *    The animation loop NEVER resets or jumps when songs change. Wave geometry continues
 *    flowing seamlessly while the colors smoothly morph across palettes over 1100ms.
 * 5. Screen Lock / Background Audio Preservation:
 *    Automatically pauses canvas rendering when the phone is locked or document.hidden is true,
 *    consuming 0% CPU and 0% battery while audio continues uninterrupted.
 * 6. Responsive & Reduced-Motion Safe:
 *    Automatically adapts to screen sizes and high-DPI displays; slows motion by 85% when
 *    prefers-reduced-motion is requested.
 */
export function DynamicPlayerBackground({
  song,
  artworkUrl: explicitArtworkUrl,
  className = '',
}: DynamicPlayerBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const artworkUrl = useMemo(() => {
    if (explicitArtworkUrl) return explicitArtworkUrl
    if (!song) return ''
    return getArtworkUrl(song.image, '500x500') || getArtworkUrl(song.image, '150x150') || ''
  }, [song, explicitArtworkUrl])

  const songId = song?.id || ''
  const songName = song?.name || ''

  // Stable track key bound to both track ID and artwork URL
  const trackKey = useMemo(() => {
    if (!songId && !artworkUrl) return 'default'
    return `${songId}::${artworkUrl}`
  }, [songId, artworkUrl])

  // Immediate cache lookup for zero-flash initial render
  const initialPalette = useMemo(() => {
    return getCachedPalette(songId, artworkUrl) || DEFAULT_HEARTTUNE_PALETTE
  }, [songId, artworkUrl])

  const [currentPalette, setCurrentPalette] = useState<PlayerPalette>(initialPalette)

  // Track request version to strictly prevent stale asynchronous extractions from overwriting newer tracks
  const requestIdRef = useRef(0)
  const activeSongIdRef = useRef<string>(songId)
  const activeExtractionRef = useRef<{ songId: string; cancelled: boolean }>({
    songId,
    cancelled: false,
  })

  // Target colors ref for the continuous animation loop to smoothly interpolate toward
  const colorsRef = useRef<{
    current: {
      primary: RgbColor
      secondary: RgbColor
      accent: RgbColor
      tertiary: RgbColor
      primaryCrest: RgbColor
      secondaryCrest: RgbColor
      accentCrest: RgbColor
      tertiaryCrest: RgbColor
    }
    target: {
      primary: RgbColor
      secondary: RgbColor
      accent: RgbColor
      tertiary: RgbColor
      primaryCrest: RgbColor
      secondaryCrest: RgbColor
      accentCrest: RgbColor
      tertiaryCrest: RgbColor
    }
  }>({
    current: {
      primary: parseRgb(initialPalette.primary, [24, 76, 170]),
      secondary: parseRgb(initialPalette.secondary, [6, 182, 212]),
      accent: parseRgb(initialPalette.accent, [147, 51, 234]),
      tertiary: parseRgb(initialPalette.tertiary, [236, 72, 153]),
      primaryCrest: parseRgb(initialPalette.primaryCrest, [96, 165, 250]),
      secondaryCrest: parseRgb(initialPalette.secondaryCrest, [103, 232, 249]),
      accentCrest: parseRgb(initialPalette.accentCrest, [216, 180, 254]),
      tertiaryCrest: parseRgb(initialPalette.tertiaryCrest, [244, 114, 182]),
    },
    target: {
      primary: parseRgb(initialPalette.primary, [24, 76, 170]),
      secondary: parseRgb(initialPalette.secondary, [6, 182, 212]),
      accent: parseRgb(initialPalette.accent, [147, 51, 234]),
      tertiary: parseRgb(initialPalette.tertiary, [236, 72, 153]),
      primaryCrest: parseRgb(initialPalette.primaryCrest, [96, 165, 250]),
      secondaryCrest: parseRgb(initialPalette.secondaryCrest, [103, 232, 249]),
      accentCrest: parseRgb(initialPalette.accentCrest, [216, 180, 254]),
      tertiaryCrest: parseRgb(initialPalette.tertiaryCrest, [244, 114, 182]),
    },
  })

  // Update target colors when currentPalette changes
  useEffect(() => {
    colorsRef.current.target = {
      primary: parseRgb(currentPalette.primary, [24, 76, 170]),
      secondary: parseRgb(currentPalette.secondary, [6, 182, 212]),
      accent: parseRgb(currentPalette.accent, [147, 51, 234]),
      tertiary: parseRgb(currentPalette.tertiary, [236, 72, 153]),
      primaryCrest: parseRgb(currentPalette.primaryCrest || currentPalette.primary, [96, 165, 250]),
      secondaryCrest: parseRgb(currentPalette.secondaryCrest || currentPalette.secondary, [103, 232, 249]),
      accentCrest: parseRgb(currentPalette.accentCrest || currentPalette.accent, [216, 180, 254]),
      tertiaryCrest: parseRgb(currentPalette.tertiaryCrest || currentPalette.tertiary, [244, 114, 182]),
    }
  }, [currentPalette])

  // Palette extraction lifecycle
  useEffect(() => {
    const currentSongId = songId
    const currentArtworkUrl = artworkUrl
    activeSongIdRef.current = currentSongId

    // Invalidate any previous in-flight extraction
    activeExtractionRef.current.cancelled = true
    const thisExtraction = { songId: currentSongId, cancelled: false }
    activeExtractionRef.current = thisExtraction

    const thisRequestId = ++requestIdRef.current

    const applyNewPalette = (next: PlayerPalette, forSongId: string) => {
      // Abort if track changed while resolving
      if (activeSongIdRef.current !== forSongId) return

      setCurrentPalette(next)

      if (
        typeof window !== 'undefined' &&
        (window as unknown as { __HEARTTUNE_DEBUG_AURORA?: boolean }).__HEARTTUNE_DEBUG_AURORA
      ) {
        console.debug(
          `[HeartTune Wave] TRACK: "${songName}" | TRACK_ID: ${forSongId} | REQ_ID: #${thisRequestId}`,
          `\nARTWORK: ${currentArtworkUrl}`,
          `\nCACHE_KEY: ${currentSongId}::${currentArtworkUrl}`,
          `\nFINAL_PALETTE:`,
          {
            primary: next.primary,
            secondary: next.secondary,
            accent: next.accent,
            tertiary: next.tertiary,
            darkBase: next.darkBase,
          }
        )
      }
    }

    // 1. If already cached, apply immediately without delay
    const cached = getCachedPalette(currentSongId, currentArtworkUrl)
    if (cached) {
      applyNewPalette(cached, currentSongId)
      return
    }

    // 2. Asynchronously extract palette from the active track's album artwork
    let isMounted = true
    void extractArtworkPalette(currentArtworkUrl, currentSongId, songName).then((newPalette) => {
      // Stale async result prevention:
      // Discard if component unmounted, request cancelled, or a newer song request has been initiated
      if (!isMounted || thisExtraction.cancelled || thisRequestId !== requestIdRef.current) {
        return
      }
      if (activeSongIdRef.current !== currentSongId) {
        return
      }

      applyNewPalette(newPalette, currentSongId)
    })

    return () => {
      isMounted = false
      thisExtraction.cancelled = true
    }
  }, [trackKey, songId, artworkUrl, songName])

  // Canvas Wave Rendering Engine:
  // Mathematical compound-harmonic deforming waves with smooth color morphing
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    let animationFrameId = 0
    let lastTimestamp = performance.now()
    let elapsedWaveTime = 0
    let isRunning = true

    // Check prefers-reduced-motion
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const motionSpeedMultiplier = prefersReducedMotion ? 0.15 : 1.0

    // Resize handling with devicePixelRatio scaling
    let width = 0
    let height = 0

    const resize = () => {
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = rect.width
      height = rect.height
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    resize()
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)

    // Visibility handling: pause when screen is locked or tab is hidden
    const handleVisibilityChange = () => {
      if (document.hidden) {
        isRunning = false
        cancelAnimationFrame(animationFrameId)
      } else {
        if (!isRunning) {
          isRunning = true
          lastTimestamp = performance.now()
          animationFrameId = requestAnimationFrame(renderFrame)
        }
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    // 4 Layered Wave Field Specifications (Compound Harmonics)
    const waveDefs = [
      {
        // Wave 1: Upper Canopy Wave (Primary Color)
        colorKey: 'primary' as const,
        crestKey: 'primaryCrest' as const,
        baseYRatio: 0.20,
        amp1: 38,
        freq1: 0.0034,
        speed1: 0.22,
        phase1: 0.2,
        amp2: 22,
        freq2: 0.0072,
        speed2: -0.16,
        phase2: 1.4,
        amp3: 14,
        freq3: 0.0125,
        speed3: 0.28,
        driftAmp: 16,
        driftSpeed: 0.12,
        crestAlpha: 0.44,
        bodyAlpha: 0.26,
        fadeAlpha: 0.08,
      },
      {
        // Wave 2: Mid-Upper Serpentine Wave (Secondary Color)
        colorKey: 'secondary' as const,
        crestKey: 'secondaryCrest' as const,
        baseYRatio: 0.38,
        amp1: 44,
        freq1: 0.0028,
        speed1: -0.18,
        phase1: 2.1,
        amp2: 26,
        freq2: 0.0064,
        speed2: 0.24,
        phase2: 0.7,
        amp3: 16,
        freq3: 0.011,
        speed3: -0.22,
        driftAmp: 20,
        driftSpeed: 0.09,
        crestAlpha: 0.40,
        bodyAlpha: 0.22,
        fadeAlpha: 0.06,
      },
      {
        // Wave 3: Lower Horizon Wave (Accent Color)
        colorKey: 'accent' as const,
        crestKey: 'accentCrest' as const,
        baseYRatio: 0.64,
        amp1: 50,
        freq1: 0.0031,
        speed1: 0.20,
        phase1: 3.6,
        amp2: 28,
        freq2: 0.0068,
        speed2: -0.22,
        phase2: 1.8,
        amp3: 18,
        freq3: 0.013,
        speed3: 0.32,
        driftAmp: 18,
        driftSpeed: 0.14,
        crestAlpha: 0.46,
        bodyAlpha: 0.28,
        fadeAlpha: 0.09,
      },
      {
        // Wave 4: Bottom Base Wave (Tertiary Color)
        colorKey: 'tertiary' as const,
        crestKey: 'tertiaryCrest' as const,
        baseYRatio: 0.82,
        amp1: 40,
        freq1: 0.0025,
        speed1: -0.14,
        phase1: 4.8,
        amp2: 24,
        freq2: 0.0056,
        speed2: 0.18,
        phase2: 2.6,
        amp3: 14,
        freq3: 0.0098,
        speed3: -0.16,
        driftAmp: 14,
        driftSpeed: 0.08,
        crestAlpha: 0.36,
        bodyAlpha: 0.20,
        fadeAlpha: 0.05,
      },
    ]

    const renderFrame = (now: number) => {
      const dt = Math.min((now - lastTimestamp) / 1000, 0.1)
      lastTimestamp = now
      elapsedWaveTime += dt * motionSpeedMultiplier

      if (width <= 0 || height <= 0) {
        animationFrameId = requestAnimationFrame(renderFrame)
        return
      }

      // Smooth color morphing: lerp current RGB toward target RGB
      const lerpFactor = 1 - Math.exp(-dt * 2.8)
      const colors = colorsRef.current
      for (const key of ['primary', 'secondary', 'accent', 'tertiary', 'primaryCrest', 'secondaryCrest', 'accentCrest', 'tertiaryCrest'] as const) {
        colors.current[key].r = lerp(colors.current[key].r, colors.target[key].r, lerpFactor)
        colors.current[key].g = lerp(colors.current[key].g, colors.target[key].g, lerpFactor)
        colors.current[key].b = lerp(colors.current[key].b, colors.target[key].b, lerpFactor)
      }

      // Clear frame
      ctx.clearRect(0, 0, width, height)

      // Use screen blending for silky luminous wave overlap
      ctx.globalCompositeOperation = 'screen'

      const numPoints = 72
      const step = (width + 120) / numPoints

      // Render each deforming flowing wave field
      for (let w = 0; w < waveDefs.length; w++) {
        const wave = waveDefs[w]
        const col = colors.current[wave.colorKey]
        const crestCol = colors.current[wave.crestKey]

        const r = Math.round(col.r)
        const g = Math.round(col.g)
        const b = Math.round(col.b)

        const crR = Math.round(crestCol.r)
        const crG = Math.round(crestCol.g)
        const crB = Math.round(crestCol.b)

        const baseY = height * wave.baseYRatio
        const t = elapsedWaveTime

        const points: { x: number; y: number }[] = []

        for (let i = 0; i <= numPoints; i++) {
          const x = -60 + i * step

          // Compound harmonic wave calculation: continuously deforms wave curvature
          const y =
            baseY +
            wave.amp1 * Math.sin(x * wave.freq1 + t * wave.speed1 + wave.phase1) +
            wave.amp2 * Math.cos(x * wave.freq2 - t * wave.speed2 + wave.phase2) +
            wave.amp3 * Math.sin(x * wave.freq3 + t * wave.speed3) +
            Math.sin(t * wave.driftSpeed + w) * wave.driftAmp

          points.push({ x, y })
        }

        // 1. Draw and Fill Wave Body Curtain
        ctx.beginPath()
        ctx.moveTo(points[0].x, points[0].y)

        // Smooth curve through points using quadratic bezier midpoints
        for (let i = 1; i < points.length - 1; i++) {
          const xc = (points[i].x + points[i + 1].x) / 2
          const yc = (points[i].y + points[i + 1].y) / 2
          ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc)
        }
        ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y)

        // Close path down to bottom of canvas
        ctx.lineTo(width + 80, height + 80)
        ctx.lineTo(-80, height + 80)
        ctx.closePath()

        let minY = points[0].y
        for (let i = 1; i < points.length; i++) {
          if (points[i].y < minY) minY = points[i].y
        }

        const grad = ctx.createLinearGradient(0, minY, 0, height + 40)
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${wave.crestAlpha})`)
        grad.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, ${wave.bodyAlpha})`)
        grad.addColorStop(0.70, `rgba(${r}, ${g}, ${b}, ${wave.fadeAlpha})`)
        grad.addColorStop(1.0, `rgba(${r}, ${g}, ${b}, 0)`)

        ctx.fillStyle = grad
        ctx.fill()

        // 2. Draw Luminous Wave Crest Highlight Stroke
        ctx.beginPath()
        ctx.moveTo(points[0].x, points[0].y)
        for (let i = 1; i < points.length - 1; i++) {
          const xc = (points[i].x + points[i + 1].x) / 2
          const yc = (points[i].y + points[i + 1].y) / 2
          ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc)
        }
        ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y)

        const strokeGrad = ctx.createLinearGradient(0, 0, width, 0)
        strokeGrad.addColorStop(0, `rgba(${crR}, ${crG}, ${crB}, 0)`)
        strokeGrad.addColorStop(0.18, `rgba(${crR}, ${crG}, ${crB}, 0.70)`)
        strokeGrad.addColorStop(0.50, `rgba(${crR}, ${crG}, ${crB}, 0.95)`)
        strokeGrad.addColorStop(0.82, `rgba(${crR}, ${crG}, ${crB}, 0.70)`)
        strokeGrad.addColorStop(1.0, `rgba(${crR}, ${crG}, ${crB}, 0)`)

        ctx.strokeStyle = strokeGrad
        ctx.lineWidth = 2.0
        ctx.stroke()

        // 3. Delicate Internal Ridge Line for crystalline depth
        ctx.beginPath()
        ctx.moveTo(points[0].x, points[0].y + 14)
        for (let i = 1; i < points.length - 1; i++) {
          const xc = (points[i].x + points[i + 1].x) / 2
          const yc = (points[i].y + points[i + 1].y) / 2 + 14 + Math.sin(points[i].x * 0.006) * 6
          ctx.quadraticCurveTo(points[i].x, points[i].y + 14, xc, yc)
        }
        ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y + 14)

        ctx.strokeStyle = strokeGrad
        ctx.lineWidth = 1.0
        ctx.globalAlpha = 0.35
        ctx.stroke()
        ctx.globalAlpha = 1.0
      }

      ctx.globalCompositeOperation = 'source-over'
      animationFrameId = requestAnimationFrame(renderFrame)
    }

    animationFrameId = requestAnimationFrame(renderFrame)

    return () => {
      cancelAnimationFrame(animationFrameId)
      resizeObserver.disconnect()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  // Stop-color transition style applied to SVG stops for smooth 1100ms palette morphing
  const stopTransitionStyle = useMemo(
    () => ({
      transition: 'stop-color 1100ms cubic-bezier(0.4, 0, 0.2, 1)',
    }),
    []
  )

  const rootStyle = useMemo(
    () =>
      ({
        '--aurora-dark-base': currentPalette.darkBase,
        '--aurora-primary': currentPalette.primary,
        '--aurora-secondary': currentPalette.secondary,
        '--aurora-accent': currentPalette.accent,
        '--aurora-tertiary': currentPalette.tertiary,
        '--aurora-ambient-glow': currentPalette.ambientGlow,
        '--aurora-secondary-glow': currentPalette.secondaryGlow,
        '--aurora-accent-glow': currentPalette.accentGlow,
        '--aurora-ribbon-glow': currentPalette.ribbonGlow,
        '--aurora-primary-crest': currentPalette.primaryCrest || currentPalette.primary,
        '--aurora-secondary-crest': currentPalette.secondaryCrest || currentPalette.secondary,
        '--aurora-accent-crest': currentPalette.accentCrest || currentPalette.accent,
        '--aurora-tertiary-crest': currentPalette.tertiaryCrest || currentPalette.tertiary,
      } as React.CSSProperties),
    [currentPalette]
  )

  const primaryCrestColor = currentPalette.primaryCrest || currentPalette.primary
  const secondaryCrestColor = currentPalette.secondaryCrest || currentPalette.secondary
  const accentCrestColor = currentPalette.accentCrest || currentPalette.accent
  const tertiaryCrestColor = currentPalette.tertiaryCrest || currentPalette.tertiary

  return (
    <div
      className={`player-aurora-root ${className}`}
      style={rootStyle}
      aria-hidden="true"
    >
      {/* Layer 1: Foundational Dark Tinted Base */}
      <div
        className="player-aurora-base"
        style={{
          background: currentPalette.darkBase,
          transition: 'background 1200ms cubic-bezier(0.4, 0, 0.2, 1)',
        }}
      />

      {/* Persistent Wave Motion Stage:
          Features hardware-accelerated Canvas wave field with deforming curves,
          plus synchronized semantic wave structures. */}
      <div className="player-wave-stage">
        {/* Active Living Wave Field Canvas */}
        <canvas ref={canvasRef} className="player-wave-canvas" />

        {/* Wave 1: Primary Dominant Wave */}
        <div className="player-wave player-aurora-primary">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-primary" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.primary}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="40%"
                  stopColor={currentPalette.ambientGlow}
                  stopOpacity="0.48"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="80%"
                  stopColor={currentPalette.ambientGlow}
                  stopOpacity="0.15"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="100%"
                  stopColor="transparent"
                  stopOpacity="0"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
              </linearGradient>

              <linearGradient id="aurora-crest-primary" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="transparent" stopOpacity="0" />
                <stop
                  offset="15%"
                  stopColor={primaryCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={primaryCrestColor}
                  stopOpacity="1"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={primaryCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop offset="100%" stopColor="transparent" stopOpacity="0" />
              </linearGradient>
            </defs>

            <path
              className="player-wave-body player-wave-path-primary"
              d="M-80,-60 L1520,-60 L1520,240 C1280,140 1020,320 740,200 C480,90 240,280 -80,170 Z"
              fill="url(#aurora-grad-primary)"
            />
            <path
              className="player-wave-crest"
              d="M-80,170 C240,280 480,90 740,200 C1020,320 1280,140 1520,240"
              fill="none"
              stroke="url(#aurora-crest-primary)"
              strokeWidth="2.2"
            />
          </svg>
        </div>

        {/* Wave 2: Secondary Offset Wave */}
        <div className="player-wave player-aurora-secondary">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-secondary" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.secondary}
                  stopOpacity="0.72"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="45%"
                  stopColor={currentPalette.secondaryGlow}
                  stopOpacity="0.45"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="80%"
                  stopColor={currentPalette.secondaryGlow}
                  stopOpacity="0.14"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="100%"
                  stopColor="transparent"
                  stopOpacity="0"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
              </linearGradient>

              <linearGradient id="aurora-crest-secondary" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="transparent" stopOpacity="0" />
                <stop
                  offset="20%"
                  stopColor={secondaryCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="55%"
                  stopColor={secondaryCrestColor}
                  stopOpacity="1"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={secondaryCrestColor}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop offset="100%" stopColor="transparent" stopOpacity="0" />
              </linearGradient>
            </defs>

            <path
              className="player-wave-body player-wave-path-secondary"
              d="M1520,-50 L1520,950 L950,950 C1160,780 1380,620 1240,430 C1100,240 1320,110 1520,-50 Z"
              fill="url(#aurora-grad-secondary)"
            />
            <path
              className="player-wave-crest"
              d="M1520,-50 C1320,110 1100,240 1240,430 C1380,620 1160,780 950,950"
              fill="none"
              stroke="url(#aurora-crest-secondary)"
              strokeWidth="2.2"
            />
          </svg>
        </div>

        {/* Wave 3: Accent Wave */}
        <div className="player-wave player-aurora-accent">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-accent" x1="0%" y1="100%" x2="0%" y2="0%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.accent}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="45%"
                  stopColor={currentPalette.accentGlow}
                  stopOpacity="0.48"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="80%"
                  stopColor={currentPalette.accentGlow}
                  stopOpacity="0.16"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="100%"
                  stopColor="transparent"
                  stopOpacity="0"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
              </linearGradient>

              <linearGradient id="aurora-crest-accent" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="transparent" stopOpacity="0" />
                <stop
                  offset="15%"
                  stopColor={accentCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={accentCrestColor}
                  stopOpacity="1"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={accentCrestColor}
                  stopOpacity="0.80"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop offset="100%" stopColor="transparent" stopOpacity="0" />
              </linearGradient>
            </defs>

            <path
              className="player-wave-body player-wave-path-accent"
              d="M-80,620 C220,490 480,710 820,570 C1160,450 1380,660 1520,550 L1520,960 L-80,960 Z"
              fill="url(#aurora-grad-accent)"
            />
            <path
              className="player-wave-crest"
              d="M-80,620 C220,490 480,710 820,570 C1160,450 1380,660 1520,550"
              fill="none"
              stroke="url(#aurora-crest-accent)"
              strokeWidth="2.2"
            />
          </svg>
        </div>

        {/* Wave 4: Tertiary / Supporting Ribbon Wave */}
        <div className="player-wave player-aurora-ribbon">
          <svg
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="none"
            className="player-wave-svg"
          >
            <defs>
              <linearGradient id="aurora-grad-ribbon" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop
                  offset="0%"
                  stopColor={currentPalette.tertiary}
                  stopOpacity="0.65"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={currentPalette.ribbonGlow}
                  stopOpacity="0.40"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={currentPalette.ribbonGlow}
                  stopOpacity="0.14"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="100%"
                  stopColor="transparent"
                  stopOpacity="0"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
              </linearGradient>

              <linearGradient id="aurora-crest-ribbon" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="transparent" stopOpacity="0" />
                <stop
                  offset="20%"
                  stopColor={tertiaryCrestColor}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="50%"
                  stopColor={tertiaryCrestColor}
                  stopOpacity="0.95"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop
                  offset="85%"
                  stopColor={tertiaryCrestColor}
                  stopOpacity="0.75"
                  className="player-wave-stop"
                  style={stopTransitionStyle}
                />
                <stop offset="100%" stopColor="transparent" stopOpacity="0" />
              </linearGradient>
            </defs>

            <path
              className="player-wave-body player-wave-path-ribbon"
              d="M-80,340 C260,200 520,500 880,340 C1220,190 1380,460 1520,350 L1520,490 C1380,620 1200,360 880,500 C520,650 240,380 -80,520 Z"
              fill="url(#aurora-grad-ribbon)"
            />
            <path
              className="player-wave-crest"
              d="M-80,340 C260,200 520,500 880,340 C1220,190 1380,460 1520,350"
              fill="none"
              stroke="url(#aurora-crest-ribbon)"
              strokeWidth="2.0"
            />
          </svg>
        </div>
      </div>

      {/* Layer 5: Dark Center Vignette Layer
          Subtly clears the center for the album artwork to pop crisply in 3D
          while leaving the surrounding flowing wave field vibrant */}
      <div className="player-aurora-vignette" />

      {/* Layer 6: Readability Overlay
          Ensures the top status bar / header and bottom playback controls stay sharp */}
      <div className="player-aurora-readability-overlay" />
    </div>
  )
}

export default DynamicPlayerBackground
