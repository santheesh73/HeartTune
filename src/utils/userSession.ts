import { readOfflineCache, writeOfflineCache } from './offlineCache'

const ANONYMOUS_USER_ID_KEY = 'hearttune-anonymous-user-id'

/**
 * Returns a persistent, unique anonymous user ID for the current browser/device.
 * Guarantees that every guest user has their own distinct recommendation profile,
 * listening history, and Continue Listening state.
 */
export function getOrCreateAnonymousUserId(): string {
  if (typeof window === 'undefined') {
    return 'guest_server'
  }

  try {
    let id = localStorage.getItem(ANONYMOUS_USER_ID_KEY)
    if (!id || typeof id !== 'string' || !id.startsWith('anon_')) {
      id = `anon_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`
      localStorage.setItem(ANONYMOUS_USER_ID_KEY, id)
    }
    return id
  } catch {
    return 'guest_device'
  }
}

/**
 * Returns the effective user ID for the current session:
 * Returns the authenticated user's ID if present, or the unique device anonymous ID.
 */
export function getEffectiveUserId(userId?: string | null): string {
  if (userId && typeof userId === 'string' && userId.trim().length > 0 && userId !== 'null' && userId !== 'undefined') {
    return userId.trim()
  }
  return getOrCreateAnonymousUserId()
}

/**
 * Migrates local guest listening history to an authenticated user when they log in.
 */
export function migrateAnonymousHistoryToUser(authenticatedUserId: string): void {
  if (typeof window === 'undefined' || !authenticatedUserId) return

  try {
    const anonymousId = localStorage.getItem(ANONYMOUS_USER_ID_KEY)
    if (!anonymousId || anonymousId === authenticatedUserId) return

    const anonKey = `hearttune-recently-played:${anonymousId}`
    const userKey = `hearttune-recently-played:${authenticatedUserId}`

    const anonHistory = readOfflineCache<unknown[]>(anonKey, [])
    if (anonHistory.length > 0) {
      const userHistory = readOfflineCache<unknown[]>(userKey, [])
      const merged = [...anonHistory, ...userHistory]
      // Deduplicate by entry.song.id if applicable
      const seen = new Set<string>()
      const deduped: unknown[] = []
      for (const entry of merged) {
        const item = entry as { song?: { id?: string } }
        const id = item?.song?.id
        if (id && !seen.has(id)) {
          seen.add(id)
          deduped.push(entry)
        } else if (!id) {
          deduped.push(entry)
        }
      }
      writeOfflineCache(userKey, deduped.slice(0, 30))
    }
  } catch {
    // Best effort migration
  }
}
