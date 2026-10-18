/**
 * HeartTune Playback Diagnostics & Observability
 *
 * Provides structured tracking of media lifecycle events, state transitions,
 * buffering intervals, stream recoveries, and error diagnostics without logging
 * sensitive user tokens or complete signed URLs.
 */

export type PlaybackStatus =
  | 'idle'
  | 'resolving'
  | 'loading'
  | 'buffering'
  | 'playing'
  | 'paused'
  | 'ended'
  | 'error'

export interface PlaybackDiagnosticEvent {
  timestamp: number
  type: 'state_change' | 'media_event' | 'recovery' | 'error' | 'transition'
  name: string
  trackId?: string
  transitionId?: number
  details?: Record<string, unknown>
}

export class PlaybackDiagnostics {
  private history: PlaybackDiagnosticEvent[] = []
  private readonly maxHistory = 100
  private currentTrackId: string | null = null
  private currentTransitionId = 0
  private currentStatus: PlaybackStatus = 'idle'
  private bufferingStartTime: number | null = null

  private isDebugEnabled(): boolean {
    if (typeof window === 'undefined') return false
    return (
      process.env.NODE_ENV !== 'production' ||
      window.localStorage.getItem('hearttune_debug_playback') === 'true'
    )
  }

  public sanitizeUrl(url?: string): string {
    if (!url) return ''
    if (url.startsWith('blob:')) return 'blob:[local-object-url]'
    try {
      const parsed = new URL(url)
      // Extract bitrate indicator if present in path (e.g. _320.mp4)
      const bitrateMatch = parsed.pathname.match(/_([0-9]{2,3})\.mp4/)
      const bitrate = bitrateMatch ? ` (${bitrateMatch[1]}kbps)` : ''
      return `${parsed.origin}${parsed.pathname.slice(0, 30)}...${bitrate}`
    } catch {
      return url.slice(0, 40) + '...'
    }
  }

  private pushEvent(event: PlaybackDiagnosticEvent): void {
    this.history.push(event)
    if (this.history.length > this.maxHistory) {
      this.history.shift()
    }
    if (this.isDebugEnabled()) {
      console.log(`[HeartTune AudioDiagnostics] [${event.type.toUpperCase()}] ${event.name}`, {
        trackId: event.trackId,
        transitionId: event.transitionId,
        ...event.details,
      })
    }
  }

  public startSession(trackId: string, transitionId: number, details?: Record<string, unknown>): void {
    this.currentTrackId = trackId
    this.currentTransitionId = transitionId
    this.currentStatus = 'resolving'
    this.bufferingStartTime = null
    this.pushEvent({
      timestamp: Date.now(),
      type: 'transition',
      name: 'session_start',
      trackId,
      transitionId,
      details,
    })
  }

  public recordState(newStatus: PlaybackStatus, details?: Record<string, unknown>): void {
    if (this.currentStatus === newStatus && !details) return
    this.currentStatus = newStatus
    this.pushEvent({
      timestamp: Date.now(),
      type: 'state_change',
      name: newStatus,
      trackId: this.currentTrackId || undefined,
      transitionId: this.currentTransitionId,
      details,
    })
  }

  public recordMediaEvent(
    eventName: string,
    mediaElement: HTMLAudioElement | null,
    extra?: Record<string, unknown>
  ): void {
    const details: Record<string, unknown> = {
      ...extra,
    }
    if (mediaElement) {
      details.currentTime = Number(mediaElement.currentTime.toFixed(2))
      details.duration = Number(mediaElement.duration.toFixed(2)) || 0
      details.readyState = mediaElement.readyState
      details.networkState = mediaElement.networkState
      details.paused = mediaElement.paused
      details.ended = mediaElement.ended
    }
    this.pushEvent({
      timestamp: Date.now(),
      type: 'media_event',
      name: eventName,
      trackId: this.currentTrackId || undefined,
      transitionId: this.currentTransitionId,
      details,
    })
  }

  public recordBufferingStart(): void {
    if (this.bufferingStartTime === null) {
      this.bufferingStartTime = Date.now()
    }
  }

  public recordBufferingEnd(): void {
    if (this.bufferingStartTime !== null) {
      const durationMs = Date.now() - this.bufferingStartTime
      this.bufferingStartTime = null
      this.pushEvent({
        timestamp: Date.now(),
        type: 'media_event',
        name: 'buffering_resolved',
        trackId: this.currentTrackId || undefined,
        transitionId: this.currentTransitionId,
        details: { bufferingDurationMs: durationMs },
      })
    }
  }

  public recordRecoveryAttempt(attempt: number, reason: string, details?: Record<string, unknown>): void {
    this.pushEvent({
      timestamp: Date.now(),
      type: 'recovery',
      name: `attempt_${attempt}`,
      trackId: this.currentTrackId || undefined,
      transitionId: this.currentTransitionId,
      details: {
        reason,
        attempt,
        ...details,
      },
    })
  }

  public recordError(context: string, error: unknown, mediaError?: MediaError | null): void {
    const errorDetails: Record<string, unknown> = {
      context,
      message: error instanceof Error ? error.message : String(error),
      name: error instanceof Error ? error.name : 'UnknownError',
    }
    if (mediaError) {
      errorDetails.mediaErrorCode = mediaError.code
      errorDetails.mediaErrorMessage = mediaError.message
      switch (mediaError.code) {
        case 1:
          errorDetails.codeName = 'MEDIA_ERR_ABORTED'
          break
        case 2:
          errorDetails.codeName = 'MEDIA_ERR_NETWORK'
          break
        case 3:
          errorDetails.codeName = 'MEDIA_ERR_DECODE'
          break
        case 4:
          errorDetails.codeName = 'MEDIA_ERR_SRC_NOT_SUPPORTED'
          break
      }
    }
    this.pushEvent({
      timestamp: Date.now(),
      type: 'error',
      name: 'playback_error',
      trackId: this.currentTrackId || undefined,
      transitionId: this.currentTransitionId,
      details: errorDetails,
    })
  }

  public getStatus(): PlaybackStatus {
    return this.currentStatus
  }

  public getHistory(): PlaybackDiagnosticEvent[] {
    return [...this.history]
  }
}

export const playbackDiagnostics = new PlaybackDiagnostics()
