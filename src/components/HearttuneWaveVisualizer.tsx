'use client'

import React, { useEffect, useRef } from 'react'
import { audioAnalysisService, type AudioMetrics } from '../services/visualizer/audioAnalysisService'
import type { PlayerPalette } from '../services/playerPaletteService'
import { DEFAULT_MOOD_VISUAL_PROFILE, interpolateMoodVisualProfile, type MoodVisualProfile } from '../services/mood/moodEngine'

interface HearttuneWaveVisualizerProps {
  isPlaying: boolean
  palette?: PlayerPalette | null
  className?: string
  intensity?: number // 0.0 - 2.0 (default 1.0)
  isVisible?: boolean
  mode?: 'wave' | 'aurora' | 'particles' | 'spectrum' | 'pulse' | 'minimal' | 'bars'
  moodVisualProfile?: MoodVisualProfile | null
}

interface Particle {
  x: number
  y: number
  r: number
  vx: number
  vy: number
  colorIndex: number
  alpha: number
  hueOffset: number
}

function initParticles(width: number, height: number, count = 52): Particle[] {
  const particles: Particle[] = []
  const safeW = width > 0 ? width : (typeof window !== 'undefined' ? window.innerWidth : 1200)
  const safeH = height > 0 ? height : (typeof window !== 'undefined' ? window.innerHeight : 800)
  for (let i = 0; i < count; i++) {
    particles.push({
      x: Math.random() * safeW,
      y: Math.random() * safeH,
      r: 1.5 + Math.random() * 3.5,
      vx: (Math.random() - 0.5) * 0.35,
      vy: 0.2 + Math.random() * 0.45,
      colorIndex: i % 4,
      alpha: 0.35 + Math.random() * 0.45,
      hueOffset: Math.random() * Math.PI * 2,
    })
  }
  return particles
}

// Lerp helper for ultra-smooth 60fps interpolation without jitter
function lerp(start: number, end: number, factor: number): number {
  return start + (end - start) * factor
}

export function HearttuneWaveVisualizer({
  isPlaying,
  palette,
  className = '',
  intensity = 1.0,
  isVisible = true,
  mode = 'particles',
  moodVisualProfile,
}: HearttuneWaveVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const animFrameIdRef = useRef<number | null>(null)
  const renderRef = useRef<(() => void) | null>(null)
  const particlesRef = useRef<Particle[]>([])

  // Mutable smooth state to avoid React re-renders in the animation loop
  const stateRef = useRef({
    isPlaying,
    isVisible,
    intensity,
    mode: mode || 'particles',
    phase: 0,
    smoothedBass: 0,
    smoothedMid: 0,
    smoothedTreble: 0,
    smoothedEnergy: 0,
    palette: palette || null,
    moodVisualProfile: moodVisualProfile || DEFAULT_MOOD_VISUAL_PROFILE,
    targetMoodVisualProfile: moodVisualProfile || DEFAULT_MOOD_VISUAL_PROFILE,
    reducedMotion: false,
  })

  // Keep mutable state in sync with React props without restarting the loop
  useEffect(() => {
    stateRef.current.isPlaying = isPlaying
    stateRef.current.isVisible = isVisible
    stateRef.current.intensity = intensity
    stateRef.current.mode = mode || 'particles'
    if (palette) {
      stateRef.current.palette = palette
    }
    if (moodVisualProfile) {
      stateRef.current.targetMoodVisualProfile = moodVisualProfile
      stateRef.current.moodVisualProfile = moodVisualProfile
    }

    // Wake up render loop if it was idle and is now visible
    if (isVisible && !animFrameIdRef.current && renderRef.current) {
      animFrameIdRef.current = requestAnimationFrame(renderRef.current)
    }
  }, [isPlaying, isVisible, intensity, palette, mode, moodVisualProfile])

  // Check prefers-reduced-motion once
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
      stateRef.current.reducedMotion = mediaQuery.matches

      const listener = (e: MediaQueryListEvent) => {
        stateRef.current.reducedMotion = e.matches
      }
      mediaQuery.addEventListener('change', listener)
      return () => mediaQuery.removeEventListener('change', listener)
    }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    let width = 0
    let height = 0

    // Handle high-DPI retina displays
    const handleResize = () => {
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const measuredW = rect.width || canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0)
      const measuredH = rect.height || canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0)

      if (measuredW > 0 && measuredH > 0) {
        width = measuredW
        height = measuredH
        canvas.width = Math.max(1, Math.floor(width * dpr))
        canvas.height = Math.max(1, Math.floor(height * dpr))
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

        if (particlesRef.current.length === 0) {
          particlesRef.current = initParticles(width, height)
        }
      }
    }

    handleResize()
    window.addEventListener('resize', handleResize)

    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      try {
        resizeObserver = new ResizeObserver(() => {
          handleResize()
        })
        resizeObserver.observe(canvas)
        if (canvas.parentElement) {
          resizeObserver.observe(canvas.parentElement)
        }
      } catch {
        // Safe catch
      }
    }

    // Rendering loop running outside React render cycle
    const render = () => {
      const s = stateRef.current

      // If hidden/invisible or page is in background, pause loop entirely without consuming CPU
      if (!s.isVisible || (typeof document !== 'undefined' && document.hidden)) {
        animFrameIdRef.current = null
        return
      }

      // If dimensions not yet measured, attempt resize and retry
      if (width === 0 || height === 0) {
        handleResize()
        if (width === 0 || height === 0) {
          animFrameIdRef.current = requestAnimationFrame(render)
          return
        }
      }

      // If reduced motion is requested and not in ambient particles mode, render a static soft gradient wave once and pause loop
      if (s.reducedMotion && s.mode !== 'particles') {
        ctx.clearRect(0, 0, width, height)
        renderStaticAmbient(ctx, width, height, s.palette)
        animFrameIdRef.current = null
        return
      }

      // 1. Fetch real-time audio metrics from AudioAnalysisService
      const metrics: AudioMetrics = audioAnalysisService.getMetrics(s.isPlaying)

      // 2. Smoothly interpolate metrics (lerp factor 0.15 - responsive yet fluid)
      s.smoothedBass = lerp(s.smoothedBass, metrics.bass, 0.15)
      s.smoothedMid = lerp(s.smoothedMid, metrics.mid, 0.14)
      s.smoothedTreble = lerp(s.smoothedTreble, metrics.treble, 0.12)
      s.smoothedEnergy = lerp(s.smoothedEnergy, metrics.energy, 0.14)

      // Smoothly morph mood visual profile in canvas frame loop towards target without React re-renders
      if (s.targetMoodVisualProfile && s.moodVisualProfile !== s.targetMoodVisualProfile) {
        s.moodVisualProfile = interpolateMoodVisualProfile(
          s.moodVisualProfile,
          s.targetMoodVisualProfile,
          0.06
        )
      }

      // Advance wave phase based on rhythm, energy, and mood visual movement speed
      const mv = s.moodVisualProfile || DEFAULT_MOOD_VISUAL_PROFILE
      const speed = s.isPlaying
        ? (0.006 * mv.movementSpeed + s.smoothedBass * 0.008 * mv.pulseStrength + s.smoothedEnergy * 0.006 * mv.visualIntensity) * s.intensity
        : 0.0025 * mv.movementSpeed // gentle ambient drift when paused
      s.phase += speed

      // 3. Clear canvas
      ctx.clearRect(0, 0, width, height)

      // 4. Branch based on selected visualizer mode
      if (s.mode === 'aurora') {
        renderAuroraMode(ctx, width, height, s, metrics)
      } else if (s.mode === 'particles') {
        if (particlesRef.current.length === 0 && width > 0 && height > 0) {
          particlesRef.current = initParticles(width, height)
        }
        renderParticlesMode(ctx, width, height, s, metrics, particlesRef.current)
      } else if (s.mode === 'pulse') {
        renderPulseMode(ctx, width, height, s)
      } else if (s.mode === 'minimal') {
        renderMinimalMode(ctx, width, height, s)
      } else if (s.mode === 'bars' || s.mode === 'spectrum') {
        const freqData = audioAnalysisService.getFrequencyData()
        renderBarsMode(ctx, width, height, s, metrics, freqData)
      } else if (s.mode === 'wave') {
        renderWaveLayer(ctx, width, height, {
          phase: s.phase * 0.7,
          amplitude: (height * 0.12 * mv.waveAmplitude + s.smoothedBass * height * 0.22 * mv.waveAmplitude) * s.intensity * mv.visualIntensity,
          frequency: 0.004,
          yOffset: height * 0.72,
          colorStart: s.palette?.primary || 'rgb(24, 76, 170)',
          colorEnd: s.palette?.secondary || 'rgb(6, 182, 212)',
          alpha: Math.min(0.9, (0.32 + s.smoothedBass * 0.18) * Math.min(1.2, mv.visualIntensity)),
          lineWidth: 3 * Math.min(1.4, mv.visualIntensity),
          glow: (s.smoothedBass * 20) * mv.glowIntensity,
        })

        renderWaveLayer(ctx, width, height, {
          phase: s.phase * 1.1 + Math.PI / 4,
          amplitude: (height * 0.10 * mv.waveAmplitude + s.smoothedMid * height * 0.26 * mv.waveAmplitude) * s.intensity * mv.visualIntensity,
          frequency: 0.007,
          yOffset: height * 0.65,
          colorStart: s.palette?.accent || 'rgb(147, 51, 234)',
          colorEnd: s.palette?.primaryCrest || 'rgb(96, 165, 250)',
          alpha: Math.min(0.9, (0.42 + s.smoothedMid * 0.22) * Math.min(1.2, mv.visualIntensity)),
          lineWidth: 3.5 * Math.min(1.4, mv.visualIntensity),
          glow: (s.smoothedMid * 24) * mv.glowIntensity,
        })

        renderWaveLayer(ctx, width, height, {
          phase: s.phase * 1.5 + Math.PI / 2,
          amplitude: (height * 0.06 * mv.waveAmplitude + s.smoothedTreble * height * 0.16 * mv.waveAmplitude) * s.intensity * mv.visualIntensity,
          frequency: 0.012,
          yOffset: height * 0.58,
          colorStart: s.palette?.secondaryCrest || 'rgb(103, 232, 249)',
          colorEnd: s.palette?.tertiary || 'rgb(236, 72, 153)',
          alpha: Math.min(0.9, (0.5 + s.smoothedTreble * 0.25) * Math.min(1.2, mv.visualIntensity)),
          lineWidth: 2 * Math.min(1.4, mv.visualIntensity),
          glow: (metrics.isBeat ? 32 : s.smoothedTreble * 18) * mv.glowIntensity,
        })
      } else {
        // Default (and 'particles' mode): Signature ambient floating glowing particles
        if (particlesRef.current.length === 0 && width > 0 && height > 0) {
          particlesRef.current = initParticles(width, height)
        }
        renderParticlesMode(ctx, width, height, s, metrics, particlesRef.current)
      }

      animFrameIdRef.current = requestAnimationFrame(render)
    }

    renderRef.current = render

    if (stateRef.current.isVisible) {
      animFrameIdRef.current = requestAnimationFrame(render)
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && stateRef.current.isVisible) {
        if (!animFrameIdRef.current && renderRef.current) {
          animFrameIdRef.current = requestAnimationFrame(renderRef.current)
        }
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('resize', handleResize)
      if (resizeObserver) {
        resizeObserver.disconnect()
      }
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current)
        animFrameIdRef.current = null
      }
      renderRef.current = null
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      className={`pointer-events-none absolute inset-0 w-full h-full ${className}`}
      aria-hidden="true"
    />
  )
}

interface WaveConfig {
  phase: number
  amplitude: number
  frequency: number
  yOffset: number
  colorStart: string
  colorEnd: string
  alpha: number
  lineWidth: number
  glow: number
}

function renderWaveLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cfg: WaveConfig
) {
  ctx.save()

  // Gradient fill and stroke
  const grad = ctx.createLinearGradient(0, cfg.yOffset - cfg.amplitude, width, cfg.yOffset + cfg.amplitude)
  grad.addColorStop(0, cfg.colorStart)
  grad.addColorStop(1, cfg.colorEnd)

  ctx.strokeStyle = grad
  ctx.lineWidth = cfg.lineWidth
  ctx.globalAlpha = Math.min(1, Math.max(0, cfg.alpha))

  if (cfg.glow > 2) {
    ctx.shadowColor = cfg.colorStart
    ctx.shadowBlur = cfg.glow
  }

  ctx.beginPath()
  const step = 8 // evaluate every 8px for smooth cubic curves
  for (let x = 0; x <= width + step; x += step) {
    // Multi-harmonic sine equation produces natural flowing ocean wave curvature
    const y =
      cfg.yOffset +
      Math.sin(x * cfg.frequency + cfg.phase) * cfg.amplitude +
      Math.sin(x * cfg.frequency * 0.5 + cfg.phase * 0.8) * (cfg.amplitude * 0.45)

    if (x === 0) {
      ctx.moveTo(x, y)
    } else {
      ctx.lineTo(x, y)
    }
  }

  ctx.stroke()

  // Semi-transparent underbelly fill connecting to bottom of canvas
  ctx.lineTo(width, height)
  ctx.lineTo(0, height)
  ctx.closePath()

  const fillGrad = ctx.createLinearGradient(0, cfg.yOffset - cfg.amplitude, 0, height)
  fillGrad.addColorStop(0, hexToRgba(cfg.colorStart, cfg.alpha * 0.35))
  fillGrad.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = fillGrad
  ctx.fill()

  ctx.restore()
}

interface VisualizerModeState {
  phase: number
  smoothedBass: number
  smoothedMid: number
  smoothedTreble: number
  smoothedEnergy: number
  intensity: number
  palette: PlayerPalette | null
  moodVisualProfile?: MoodVisualProfile | null
  isPlaying?: boolean
}

function renderAuroraMode(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  s: VisualizerModeState,
  metrics: AudioMetrics
) {
  ctx.save()

  const mv = s.moodVisualProfile || DEFAULT_MOOD_VISUAL_PROFILE
  const primary = s.palette?.primary || 'rgb(24, 76, 170)'
  const accent = s.palette?.accent || 'rgb(147, 51, 234)'
  const secondary = s.palette?.secondary || 'rgb(6, 182, 212)'
  const crest = s.palette?.primaryCrest || 'rgb(96, 165, 250)'

  // Aurora curtains: 3 flowing ribbons undulating vertically
  const ribbons = [
    {
      colorStart: accent,
      colorEnd: primary,
      speed: 0.8 * mv.gradientSpeed,
      offset: 0,
      yBase: height * 0.45,
      amp: (height * 0.18 * mv.waveAmplitude + s.smoothedBass * height * 0.25 * mv.waveAmplitude) * s.intensity * mv.visualIntensity,
      alpha: Math.min(0.9, (0.38 + s.smoothedBass * 0.22) * Math.min(1.2, mv.visualIntensity)),
    },
    {
      colorStart: secondary,
      colorEnd: crest,
      speed: 1.1 * mv.gradientSpeed,
      offset: Math.PI / 3,
      yBase: height * 0.52,
      amp: (height * 0.14 * mv.waveAmplitude + s.smoothedMid * height * 0.22 * mv.waveAmplitude) * s.intensity * mv.visualIntensity,
      alpha: Math.min(0.9, (0.42 + s.smoothedMid * 0.25) * Math.min(1.2, mv.visualIntensity)),
    },
    {
      colorStart: crest,
      colorEnd: accent,
      speed: 1.4 * mv.gradientSpeed,
      offset: (Math.PI * 2) / 3,
      yBase: height * 0.58,
      amp: (height * 0.10 * mv.waveAmplitude + s.smoothedTreble * height * 0.18 * mv.waveAmplitude) * s.intensity * mv.visualIntensity,
      alpha: Math.min(0.9, (0.45 + s.smoothedTreble * 0.3) * Math.min(1.2, mv.visualIntensity)),
    },
  ]

  for (const r of ribbons) {
    ctx.save()
    ctx.globalAlpha = Math.min(1, Math.max(0, r.alpha))

    const grad = ctx.createLinearGradient(0, 0, width, height)
    grad.addColorStop(0, r.colorStart)
    grad.addColorStop(1, r.colorEnd)

    ctx.fillStyle = grad
    ctx.filter = metrics.isBeat ? `blur(${Math.round(12 * mv.glowIntensity)}px)` : `blur(${Math.round(16 * mv.glowIntensity)}px)`

    ctx.beginPath()
    ctx.moveTo(0, height)

    const step = 16
    for (let x = 0; x <= width + step; x += step) {
      const p = s.phase * r.speed + r.offset
      const y =
        r.yBase +
        Math.sin(x * 0.005 + p) * r.amp +
        Math.cos(x * 0.003 - p * 0.5) * (r.amp * 0.6)
      ctx.lineTo(x, y)
    }

    ctx.lineTo(width, height)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  ctx.restore()
}

function renderBarsMode(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  s: VisualizerModeState,
  metrics: AudioMetrics,
  freqData: Uint8Array
) {
  ctx.save()

  const mv = s.moodVisualProfile || DEFAULT_MOOD_VISUAL_PROFILE
  const barCount = 32
  const totalGap = width * 0.015
  const barWidth = Math.max(3, (width - totalGap * (barCount + 1)) / barCount)
  const baseY = height * 0.88
  const maxHeight = height * 0.55

  const primary = s.palette?.primary || 'rgb(24, 76, 170)'
  const accent = s.palette?.accent || 'rgb(147, 51, 234)'
  const crest = s.palette?.primaryCrest || 'rgb(96, 165, 250)'

  const binStep = Math.max(1, Math.floor(freqData.length / barCount))

  for (let i = 0; i < barCount; i++) {
    const binIdx = Math.min(freqData.length - 1, i * binStep)
    const rawVal = freqData[binIdx] / 255
    const weight = 1.0 + (i / barCount) * 0.6 // compensate higher frequency roll-off
    const normalizedVal = Math.min(1, rawVal * weight)

    // Blend with smoothed metrics so bars stay alive and organic
    const energyInfluence = (s.smoothedEnergy * 0.35 + (i < 8 ? s.smoothedBass : s.smoothedMid) * 0.65) * mv.pulseStrength
    const targetHeight = Math.max(
      6,
      (normalizedVal * maxHeight * 0.8 * mv.waveAmplitude + energyInfluence * maxHeight * 0.45) * s.intensity * mv.visualIntensity
    )

    const x = totalGap + i * (barWidth + totalGap)
    const y = baseY - targetHeight

    // Gradient bar fill
    const grad = ctx.createLinearGradient(0, y, 0, baseY)
    grad.addColorStop(0, crest)
    grad.addColorStop(0.35, accent)
    grad.addColorStop(1, primary)

    ctx.fillStyle = grad
    ctx.globalAlpha = Math.min(1, (0.75 + (i % 2 === 0 ? 0.15 : 0.05)) * Math.min(1.2, mv.visualIntensity))

    // Draw rounded bar
    const radius = Math.min(barWidth / 2, 4)
    if (ctx.roundRect) {
      ctx.beginPath()
      ctx.roundRect(x, y, barWidth, targetHeight, [radius, radius, 0, 0])
      ctx.fill()
    } else {
      ctx.fillRect(x, y, barWidth, targetHeight)
    }

    // Crest light dot on transient beats
    if (metrics.isBeat || normalizedVal > 0.6) {
      ctx.save()
      ctx.fillStyle = '#ffffff'
      ctx.globalAlpha = 0.9 * Math.min(1.2, mv.glowIntensity)
      ctx.beginPath()
      ctx.arc(x + barWidth / 2, Math.max(4, y - 4), Math.max(1.5, radius * 0.7), 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  ctx.restore()
}

function renderParticlesMode(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  s: VisualizerModeState,
  _metrics: AudioMetrics,
  particles: Particle[]
) {
  ctx.save()

  const colors = [
    s.palette?.primaryCrest || 'rgb(96, 165, 250)',
    s.palette?.accent || 'rgb(147, 51, 234)',
    s.palette?.secondary || 'rgb(6, 182, 212)',
    s.palette?.secondaryCrest || 'rgb(103, 232, 249)',
  ]

  const activeCount = particles.length

  for (let i = 0; i < activeCount; i++) {
    const p = particles[i]

    // Constant, uniform, graceful speed — maintains the exact same speed continuously without changing
    p.y -= p.vy * 0.35
    p.hueOffset = (p.hueOffset + 0.012) % (Math.PI * 2)
    p.x += p.vx * 0.35 + Math.sin(p.hueOffset) * 0.2

    // Wrap around bounds smoothly
    if (p.y < -15) {
      p.y = height + 10
      p.x = Math.random() * width
    }
    if (p.x < -15) p.x = width + 10
    if (p.x > width + 15) p.x = -10

    const radius = Math.max(1, p.r)
    const alpha = Math.min(0.9, Math.max(0.2, p.alpha))
    const color = colors[p.colorIndex]

    ctx.save()
    ctx.globalAlpha = alpha
    ctx.fillStyle = color
    ctx.shadowColor = color
    ctx.shadowBlur = 8

    ctx.beginPath()
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  ctx.restore()
}

function renderPulseMode(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  s: VisualizerModeState
) {
  ctx.save()

  const mv = s.moodVisualProfile || DEFAULT_MOOD_VISUAL_PROFILE
  const centerX = width * 0.5
  const centerY = height * 0.58
  const baseRadius = Math.min(width, height) * 0.22

  const primary = s.palette?.primary || 'rgb(24, 76, 170)'
  const accent = s.palette?.accent || 'rgb(147, 51, 234)'
  const crest = s.palette?.primaryCrest || 'rgb(96, 165, 250)'

  const ringCount = 3
  for (let r = 0; r < ringCount; r++) {
    const ringOffset = (r * Math.PI) / 3
    const expansion = (s.smoothedBass * 0.45 * mv.pulseStrength + s.smoothedEnergy * 0.35 * mv.visualIntensity) * (r + 1) * 35 * s.intensity
    const breath = Math.sin(s.phase * 1.2 * mv.movementSpeed + ringOffset) * (8 + r * 6) * mv.waveAmplitude
    const radius = Math.max(10, baseRadius * (0.65 + r * 0.4) + expansion + breath)

    const grad = ctx.createRadialGradient(
      centerX,
      centerY,
      Math.max(0, radius * 0.4),
      centerX,
      centerY,
      radius
    )
    const ringColor = r === 0 ? accent : r === 1 ? crest : primary
    const alpha = Math.max(0.08, (0.32 - r * 0.08 + s.smoothedBass * 0.22 * mv.pulseStrength) * s.intensity * Math.min(1.2, mv.visualIntensity))

    grad.addColorStop(0, hexToRgba(ringColor, alpha * 0.7))
    grad.addColorStop(0.7, hexToRgba(ringColor, alpha * 0.35))
    grad.addColorStop(1, 'rgba(0,0,0,0)')

    ctx.save()
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  ctx.restore()
}

function renderMinimalMode(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  s: VisualizerModeState
) {
  const mv = s.moodVisualProfile || DEFAULT_MOOD_VISUAL_PROFILE
  // Single subtle horizontal wave line with minimal distraction modulated by mood
  const amplitude = (height * 0.035 * mv.waveAmplitude + s.smoothedBass * height * 0.06 * mv.waveAmplitude) * s.intensity * mv.visualIntensity
  renderWaveLayer(ctx, width, height, {
    phase: s.phase * 0.4 * mv.movementSpeed,
    amplitude,
    frequency: 0.003,
    yOffset: height * 0.74,
    colorStart: s.palette?.primaryCrest || 'rgb(96, 165, 250)',
    colorEnd: s.palette?.accent || 'rgb(147, 51, 234)',
    alpha: Math.min(0.8, (0.22 + s.smoothedBass * 0.08) * Math.min(1.1, mv.visualIntensity)),
    lineWidth: 1.8 * Math.min(1.3, mv.visualIntensity),
    glow: 0,
  })
}

function renderStaticAmbient(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette?: PlayerPalette | null
) {
  const primary = palette?.primary || 'rgb(24, 76, 170)'
  const accent = palette?.accent || 'rgb(147, 51, 234)'

  const grad = ctx.createRadialGradient(width * 0.5, height * 0.7, 50, width * 0.5, height * 0.7, width * 0.6)
  grad.addColorStop(0, hexToRgba(accent, 0.25))
  grad.addColorStop(0.6, hexToRgba(primary, 0.15))
  grad.addColorStop(1, 'rgba(0,0,0,0)')

  ctx.fillStyle = grad
  ctx.fillRect(0, 0, width, height)
}

function hexToRgba(colorStr: string, alpha: number): string {
  if (colorStr.startsWith('rgb(')) {
    return colorStr.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`)
  }
  return colorStr
}

export default HearttuneWaveVisualizer
