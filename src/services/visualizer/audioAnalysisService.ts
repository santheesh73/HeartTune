/**
 * HeartTune Audio Analysis Service
 *
 * Connects the persistent HTMLAudioElement to the Web Audio API AnalyserNode
 * to provide real-time, frequency and time-domain musical metrics.
 *
 * CRITICAL ARCHITECTURAL CONSTRAINTS:
 * 1. ZERO disruption to audio playback, volume, seeking, queue, or Media Session.
 * 2. Independent failure handling: if Web Audio fails (CORS, autoplay policy),
 *    playback continues completely unaffected, and smooth fallback metrics are provided.
 * 3. Never creates a second Audio element or second playback stream.
 * 4. AudioContext is only initialized upon user gesture/interaction.
 */

export interface AudioMetrics {
  bass: number       // 0.0 - 1.0 (20Hz - 250Hz energy)
  mid: number        // 0.0 - 1.0 (250Hz - 2kHz vocal/melodic energy)
  treble: number     // 0.0 - 1.0 (2kHz - 16kHz brilliance/shimmer)
  energy: number     // 0.0 - 1.0 (overall RMS amplitude)
  isBeat: boolean    // transient low-frequency pulse detection
  isPlaying: boolean
}

class AudioAnalysisService {
  private audioContext: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private sourceNode: MediaElementAudioSourceNode | null = null
  private connectedAudioElement: HTMLAudioElement | null = null

  private frequencyData: Uint8Array<ArrayBuffer> = new Uint8Array(64)
  private timeDomainData: Uint8Array<ArrayBuffer> = new Uint8Array(64)

  private isConnected = false
  private connectionAttempted = false
  private isFallbackMode = false

  // Fallback harmonic wave generator for when Web Audio is restricted by CORS or suspended
  private fallbackPhase = 0
  private lastBeatTime = 0
  private previousBass = 0

  /**
   * Safely connects the persistent audio element to Web Audio AnalyserNode.
   * Can only connect once per audio element without throwing InvalidStateError.
   */
  connect(audio: HTMLAudioElement): boolean {
    if (typeof window === 'undefined') return false
    if (!audio) return false

    // Already connected to this exact element
    if (this.connectedAudioElement === audio && this.isConnected) {
      return true
    }

    if (this.connectionAttempted && this.connectedAudioElement === audio) {
      return this.isConnected
    }

    this.connectedAudioElement = audio
    this.connectionAttempted = true

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) {
        this.isFallbackMode = true
        return false
      }

      // Create context if not already created
      if (!this.audioContext) {
        this.audioContext = new AudioCtx()
      }

      // Configure AnalyserNode
      const analyser = this.audioContext.createAnalyser()
      analyser.fftSize = 128 // 64 frequency bins, ideal for fast 60fps wave rendering
      analyser.smoothingTimeConstant = 0.82 // smooth interpolation without jitter
      analyser.minDecibels = -90
      analyser.maxDecibels = -10

      this.analyser = analyser
      this.frequencyData = new Uint8Array(analyser.frequencyBinCount)
      this.timeDomainData = new Uint8Array(analyser.frequencyBinCount)

      // Connect: audio -> source -> analyser -> destination
      // Using MediaElementSource routes audio through the Web Audio graph
      try {
        const source = this.audioContext.createMediaElementSource(audio)
        source.connect(analyser)
        analyser.connect(this.audioContext.destination)
        this.sourceNode = source
        this.isConnected = true
        this.isFallbackMode = false
        return true
      } catch (nodeErr) {
        console.warn('[AudioAnalysis] MediaElementSource routing note:', nodeErr)
        // If already connected or restricted, enable graceful fallback metrics
        this.isFallbackMode = true
        return false
      }
    } catch (err) {
      console.warn('[AudioAnalysis] Web Audio initialization deferred:', err)
      this.isFallbackMode = true
      return false
    }
  }

  /**
   * Resumes AudioContext on user interaction if suspended by browser policy
   */
  async resume(): Promise<void> {
    if (this.audioContext && this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume()
      } catch {
        // Safe catch
      }
    }
  }

  /**
   * Computes real-time frequency band metrics.
   * Executed directly in the visualizer requestAnimationFrame loop.
   */
  getMetrics(isPlaying: boolean): AudioMetrics {
    if (!isPlaying) {
      this.previousBass = 0
      return {
        bass: 0,
        mid: 0,
        treble: 0,
        energy: 0,
        isBeat: false,
        isPlaying: false,
      }
    }

    // If connected and real FFT data is available
    if (this.isConnected && this.analyser) {
      try {
        this.analyser.getByteFrequencyData(this.frequencyData)
        this.analyser.getByteTimeDomainData(this.timeDomainData)

        const binCount = this.frequencyData.length // 64 bins
        // Bins approximate distribution:
        // Bin 0-7: Bass (20Hz - 250Hz)
        // Bin 8-27: Mid / Vocals (250Hz - 2000Hz)
        // Bin 28-63: Treble / Highs (2000Hz - 16000Hz)

        let bassSum = 0
        const bassEnd = Math.min(8, binCount)
        for (let i = 0; i < bassEnd; i++) {
          bassSum += this.frequencyData[i]
        }
        const bass = bassSum / (bassEnd * 255)

        let midSum = 0
        const midEnd = Math.min(28, binCount)
        for (let i = bassEnd; i < midEnd; i++) {
          midSum += this.frequencyData[i]
        }
        const mid = midSum / ((midEnd - bassEnd) * 255)

        let trebleSum = 0
        for (let i = midEnd; i < binCount; i++) {
          trebleSum += this.frequencyData[i]
        }
        const treble = trebleSum / ((binCount - midEnd) * 255)

        const energy = (bass * 0.5) + (mid * 0.35) + (treble * 0.15)

        // Transient beat detection (detect sudden onset in bass)
        const now = performance.now()
        let isBeat = false
        if (bass > 0.45 && bass - this.previousBass > 0.18 && now - this.lastBeatTime > 240) {
          isBeat = true
          this.lastBeatTime = now
        }
        this.previousBass = bass

        // If signal is completely zero (e.g. cross-origin CORS blanking), blend with harmonic fallback
        if (energy > 0.01) {
          return {
            bass: Math.min(1, bass * 1.25),
            mid: Math.min(1, mid * 1.15),
            treble: Math.min(1, treble * 1.1),
            energy: Math.min(1, energy),
            isBeat,
            isPlaying: true,
          }
        }
      } catch {
        // Fall through to harmonic fallback
      }
    }

    // Graceful harmonic musical simulation when audio is playing
    // Ensures visualizer remains beautifully alive without stuttering
    return this.getHarmonicFallbackMetrics(isPlaying)
  }

  /**
   * Harmonic musical simulation used when Web Audio is deferred or CORS-restricted
   */
  private getHarmonicFallbackMetrics(isPlaying: boolean): AudioMetrics {
    if (!isPlaying) {
      return { bass: 0, mid: 0, treble: 0, energy: 0, isBeat: false, isPlaying: false }
    }

    this.fallbackPhase += 0.05
    const t = this.fallbackPhase

    // Organic multi-sine harmonic curve
    const bass = 0.25 + 0.22 * Math.sin(t * 1.2) + 0.15 * Math.sin(t * 2.7)
    const mid = 0.22 + 0.18 * Math.cos(t * 1.6) + 0.12 * Math.sin(t * 3.4)
    const treble = 0.18 + 0.14 * Math.sin(t * 2.2) + 0.10 * Math.cos(t * 4.1)
    const energy = (bass * 0.5) + (mid * 0.35) + (treble * 0.15)

    const now = performance.now()
    const isBeat = Math.sin(t * 1.2) > 0.88 && now - this.lastBeatTime > 350
    if (isBeat) this.lastBeatTime = now

    return {
      bass: Math.max(0, Math.min(1, bass)),
      mid: Math.max(0, Math.min(1, mid)),
      treble: Math.max(0, Math.min(1, treble)),
      energy: Math.max(0, Math.min(1, energy)),
      isBeat,
      isPlaying: true,
    }
  }

  getFrequencyData(): Uint8Array {
    return this.frequencyData
  }

  getTimeDomainData(): Uint8Array {
    return this.timeDomainData
  }

  isRealAudioConnected(): boolean {
    return this.isConnected && !this.isFallbackMode
  }
}

export const audioAnalysisService = new AudioAnalysisService()
