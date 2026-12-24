/**
 * Older versions used these keys for one copy of personal data shared by the whole device.
 * Nobody can tell whose data it was, so it is deleted instead of handed to whoever signs in.
 */
const UNSCOPED_KEYS = [
  'hearttune_queue_state',
  'hearttune_recent_searches',
  'hearttune-recently-played:last',
  'hearttune-liked-songs:last',
]

export const QUERY_CACHE_KEY = 'hearttune-query-cache'

export function removeUnscopedUserData() {
  try {
    UNSCOPED_KEYS.forEach((key) => localStorage.removeItem(key))
  } catch {
    // Storage is blocked, so there is nothing to remove.
  }
}
