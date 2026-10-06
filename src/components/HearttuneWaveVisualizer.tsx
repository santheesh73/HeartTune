'use client'

import React, { useEffect, useRef } from 'react'
import { audioAnalysisService, type AudioMetrics } from '../services/visualizer/audioAnalysisService'
import type { PlayerPalette } from '../services/playerPaletteService'

interface HearttuneWaveVisualizerProps {
  isPlaying: boolean
  palette?: PlayerPalette | null
  className?: string
  intensity?: number // 0.0 - 2.0 (default 1.0)
  isVisible?: boolean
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
}: HearttuneWaveVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const animFrameIdRef = useRef<number | null>(null)

  // Mutable smooth state to avoid React re-renders in the animation loop
  const stateRef = useRef({
    isPlaying,
    isVisible,
    intensity,
    phase: 0,
    smoothedBass: 0,
    smoothedMid: 0,
    smoothedTreble: 0,
    smoothedEnergy: 0,
    palette: palette || null,
    reducedMotion: false,
  })

  // Keep mutable state in sync with React props without restarting the loop
  useEffect(() => {
    stateRef.current.isPlaying = isPlaying
    stateRef.current.isVisible = isVisible
    stateRef.current.intensity = intensity
    if (palette) {
      stateRef.current.palette = palette
    }
  }, [isPlaying, isVisible, intensity, palette])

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
      width = rect.width
      height = rect.height
      canvas.width = Math.max(1, Math.floor(width * dpr))
      canvas.height = Math.max(1, Math.floor(height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    handleResize()
    window.addEventListener('resize', handleResize)

    // Rendering loop running outside React render cycle
    const render = () => {
      const s = stateRef.current

      // If hidden/invisible or zero dimensions, throttle loop
      if (!s.isVisible || width === 0 || height === 0) {
        animFrameIdRef.current = requestAnimationFrame(render)
        return
      }

      // If reduced motion is requested, render a static soft gradient wave
      if (s.reducedMotion) {
        ctx.clearRect(0, 0, width, height)
        renderStaticAmbient(ctx, width, height, s.palette)
        animFrameIdRef.current = requestAnimationFrame(render)
        return
      }

      // 1. Fetch real-time audio metrics from AudioAnalysisService
      const metrics: AudioMetrics = audioAnalysisService.getMetrics(s.isPlaying)

      // 2. Smoothly interpolate metrics (lerp factor 0.12 - responsive yet fluid)
      s.smoothedBass = lerp(s.smoothedBass, metrics.bass, 0.15)
      s.smoothedMid = lerp(s.smoothedMid, metrics.mid, 0.14)
      s.smoothedTreble = lerp(s.smoothedTreble, metrics.treble, 0.12)
      s.smoothedEnergy = lerp(s.smoothedEnergy, metrics.energy, 0.14)

      // Advance wave phase based on rhythm and energy
      const speed = s.isPlaying
        ? (0.018 + s.smoothedBass * 0.025 + s.smoothedEnergy * 0.02) * s.intensity
        : 0.005 // gentle ambient drift when paused
      s.phase += speed

      // 3. Clear canvas
      ctx.clearRect(0, 0, width, height)

      // 4. Render 3 layered audio-reactive waves
      // Layer 1: Deep Bass Foundation Wave (Broad, sweeping, bottom)
      renderWaveLayer(ctx, width, height, {
        phase: s.phase * 0.7,
        amplitude: (height * 0.12 + s.smoothedBass * height * 0.22) * s.intensity,
        frequency: 0.004,
        yOffset: height * 0.72,
        colorStart: s.palette?.primary || 'rgb(24, 76, 170)',
        colorEnd: s.palette?.secondary || 'rgb(6, 182, 212)',
        alpha: 0.32 + s.smoothedBass * 0.18,
        lineWidth: 3,
        glow: s.smoothedBass * 20,
      })

      // Layer 2: Vocal / Melodic Ribbon Wave (Fluid, mid-frequency reactive)
      renderWaveLayer(ctx, width, height, {
        phase: s.phase * 1.1 + Math.PI / 4,
        amplitude: (height * 0.10 + s.smoothedMid * height * 0.26) * s.intensity,
        frequency: 0.007,
        yOffset: height * 0.65,
        colorStart: s.palette?.accent || 'rgb(147, 51, 234)',
        colorEnd: s.palette?.primaryCrest || 'rgb(96, 165, 250)',
        alpha: 0.42 + s.smoothedMid * 0.22,
        lineWidth: 3.5,
        glow: s.smoothedMid * 24,
      })

      // Layer 3: High Harmonic Shimmer Wave (Fine ripples, treble & beat reactive)
      renderWaveLayer(ctx, width, height, {
        phase: s.phase * 1.5 + Math.PI / 2,
        amplitude: (height * 0.06 + s.smoothedTreble * height * 0.16) * s.intensity,
        frequency: 0.012,
        yOffset: height * 0.58,
        colorStart: s.palette?.secondaryCrest || 'rgb(103, 232, 249)',
        colorEnd: s.palette?.tertiary || 'rgb(236, 72, 153)',
        alpha: 0.5 + s.smoothedTreble * 0.25,
        lineWidth: 2,
        glow: metrics.isBeat ? 32 : s.smoothedTreble * 18,
      })

      animFrameIdRef.current = requestAnimationFrame(render)
    }

    animFrameIdRef.current = requestAnimationFrame(render)

    return () => {
      window.removeEventListener('resize', handleResize)
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current)
      }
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
