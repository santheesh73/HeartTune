/**
 * HeartTune Performance & Diagnostic Instrumentation
 *
 * Tracks native-app startup milestones, route transition latency,
 * and audio pipeline metrics. Logs only in development or when
 * localStorage.getItem('hearttune_perf_debug') === 'true'.
 */

export type PerformanceMilestone =
  | 'APP_START'
  | 'APP_SHELL_READY'
  | 'CACHE_HYDRATION_START'
  | 'CACHE_HYDRATION_COMPLETE'
  | 'HOME_DATA_START'
  | 'HOME_DATA_COMPLETE'
  | 'FIRST_CONTENT_RENDER'
  | 'CURRENT_TRACK_RESTORED'
  | 'ARTWORK_READY'
  | 'AUDIO_SOURCE_REQUEST'
  | 'AUDIO_SOURCE_READY'
  | 'PLAYBACK_START'

class PerformanceTracker {
  private startTime: number = typeof performance !== 'undefined' ? performance.now() : Date.now()
  private timestamps = new Map<string, number>()
  private routeStartTimes = new Map<string, number>()

  private isDebugEnabled(): boolean {
    if (typeof window === 'undefined') return false
    return (
      process.env.NODE_ENV !== 'production' ||
      window.localStorage.getItem('hearttune_perf_debug') === 'true'
    )
  }

  record(milestone: PerformanceMilestone, detail?: Record<string, unknown>): number {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const elapsed = now - this.startTime
    this.timestamps.set(milestone, now)

    if (this.isDebugEnabled()) {
      console.log('[Perf] ⚡ %s at +%sms', milestone, elapsed.toFixed(1), detail || '')
    }

    return elapsed
  }

  startRouteTransition(route: string): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.routeStartTimes.set(route, now)
  }

  endRouteTransition(fromRoute: string, toRoute: string): number {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const start = this.routeStartTimes.get(toRoute) || this.timestamps.get('APP_SHELL_READY') || now
    const duration = now - start
    this.routeStartTimes.delete(toRoute)

    if (this.isDebugEnabled()) {
      console.log(`[Perf] 🚀 Nav ${fromRoute} → ${toRoute}: ${duration.toFixed(1)}ms`)
    }

    return duration
  }

  getMilestone(milestone: PerformanceMilestone): number | undefined {
    return this.timestamps.get(milestone)
  }

  getAllMetrics(): Record<string, number> {
    const result: Record<string, number> = {}
    for (const [k, v] of this.timestamps.entries()) {
      result[k] = v - this.startTime
    }
    return result
  }
}

export const performanceTracker = new PerformanceTracker()
