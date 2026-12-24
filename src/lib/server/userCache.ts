export const MAX_BATCH_ITEMS = 50
const MAX_KEY_LENGTH = 300
const MAX_VALUE_BYTES = 1024 * 1024
const DEFAULT_TTL_SECONDS = 3600
const MAX_TTL_SECONDS = 24 * 60 * 60

export function userCacheKey(userId: string, key: string) {
  return `user-cache:${userId}:${key}`
}

export function isValidCacheKey(key: unknown): key is string {
  return typeof key === 'string' && key.length >= 3 && key.length <= MAX_KEY_LENGTH
}

export function isValidCacheValue(value: unknown) {
  return value !== undefined && JSON.stringify(value).length <= MAX_VALUE_BYTES
}

export function clampTtl(ttlSeconds: unknown) {
  const ttl = Math.floor(Number(ttlSeconds))
  return ttl > 0 ? Math.min(ttl, MAX_TTL_SECONDS) : DEFAULT_TTL_SECONDS
}

/** Escapes Redis glob characters so a caller-supplied string only matches literally. */
export function escapeGlob(value: string) {
  return value.replace(/[\\*?[\]]/g, '\\$&')
}
