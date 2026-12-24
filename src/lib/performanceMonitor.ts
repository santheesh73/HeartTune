/**
 * HeartTune Performance & Transition Monitor
 * Instruments critical startup metrics, route transitions, and audio latency in development.
 */

const isDev = process.env.NODE_ENV !== 'production'
const marks = new Map<string, number>()

export const PerfMonitor = {
  mark(eventName: string, meta?: Record<string, unknown>) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    marks.set(eventName, now)
    if (isDev && typeof window !== 'undefined') {
      const elapsed = Math.round(now)
      console.log('%c[Perf] %s @ %dms', 'color: #10b981; font-weight: bold;', eventName, elapsed, meta || '')
    }
  },

  measure(name: string, startMark: string, endMark?: string) {
    const start = marks.get(startMark)
    if (!start) return
    const end = endMark ? marks.get(endMark) || performance.now() : performance.now()
    const diff = Math.round(end - start)
    if (isDev) {
      console.log('%c[Perf] Duration: %s = %sms', 'color: #3b82f6; font-weight: bold;', name, diff)
    }
    return diff
  },

  trackRoute(from: string, to: string) {
    if (!isDev) return
    const now = performance.now()
    console.log('%c[Perf Route] %s → %s @ %dms', 'color: #ec4899; font-weight: bold;', from, to, Math.round(now))
  }
}
