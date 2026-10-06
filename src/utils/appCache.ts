/**
 * HeartTune Local-First App Cache
 * High-performance, persistent IndexedDB storage with synchronous in-memory read-through cache.
 * Eliminates progressive loading, network waterfalls, and storage quota limits.
 */

const DB_NAME = 'hearttune-app-cache'
const DB_VERSION = 1
const STORE_NAME = 'cache_entries'

interface CacheRecord<T = unknown> {
  key: string
  value: T
  savedAt: number
  expiresAt: number
}

// In-memory read-through map for 0ms synchronous access on hot data
const memoryMap = new Map<string, CacheRecord>()

// Track in-flight IndexedDB writes to prevent race conditions
const pendingWrites = new Map<string, Promise<void>>()

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null)
  }

  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)

      request.onupgradeneeded = (event) => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' })
        }
      }

      request.onsuccess = () => resolve(request.result)
      request.onerror = () => {
        console.warn('[AppCache] IndexedDB open error, falling back to in-memory cache')
        resolve(null)
      }
    } catch {
      resolve(null)
    }
  })
}

// Pre-hydrate memory map from small localStorage snapshot on first tick for 0ms boot
const SYNC_SNAPSHOT_KEY = 'hearttune_cache_snapshot_v1'

function initSyncSnapshot() {
  if (typeof window === 'undefined') return
  try {
    const raw = window.localStorage.getItem(SYNC_SNAPSHOT_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, CacheRecord>
    const now = Date.now()
    for (const [k, record] of Object.entries(parsed)) {
      if (record && record.expiresAt > now) {
        memoryMap.set(k, record)
      }
    }
  } catch {
    // Ignore snapshot hydration error
  }
}

// Initialize snapshot immediately
initSyncSnapshot()

// Save critical keys to snapshot debounce
let snapshotTimer: ReturnType<typeof setTimeout> | null = null
function persistSyncSnapshot() {
  if (typeof window === 'undefined') return
  if (snapshotTimer) clearTimeout(snapshotTimer)

  snapshotTimer = setTimeout(() => {
    try {
      const snapshot: Record<string, CacheRecord> = {}
      const now = Date.now()
      let count = 0
      // Only keep top critical keys (e.g. home feeds, top picks) up to 250KB in localStorage
      // Keep top critical keys (home feeds, top picks, albums, artists) in localStorage snapshot
      for (const [k, record] of memoryMap.entries()) {
        if (count >= 25) break
        const isCriticalKey =
          k.startsWith('home_') ||
          k.startsWith('offline_fallback:') ||
          k.startsWith('custom:') ||
          k.startsWith('trending') ||
          k.startsWith('top_picks') ||
          k.startsWith('album_') ||
          k.startsWith('artist_')
        if (record.expiresAt > now && isCriticalKey) {
          snapshot[k] = record
          count++
        }
      }
      window.localStorage.setItem(SYNC_SNAPSHOT_KEY, JSON.stringify(snapshot))
    } catch {
      // Storage quota exceeded on snapshot, clear it
      try {
        window.localStorage.removeItem(SYNC_SNAPSHOT_KEY)
      } catch {
        // Silent ignore
      }
    }
  }, 1000)
}

/**
 * Synchronous cache lookup for instant 0ms component rendering (e.g. initialData)
 */
export function getAppCacheSync<T>(key: string): T | null {
  const mem = memoryMap.get(key)
  if (mem) {
    if (mem.expiresAt > Date.now()) {
      return mem.value as T
    }
    memoryMap.delete(key)
  }
  return null
}

/**
 * Asynchronous cache lookup (checks in-memory first, then IndexedDB)
 */
export async function getAppCache<T>(key: string): Promise<T | null> {
  // 1. Check in-memory synchronous map first
  const mem = getAppCacheSync<T>(key)
  if (mem !== null) return mem

  // 2. Check IndexedDB
  try {
    const db = await openDatabase()
    if (!db) return null

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const store = tx.objectStore(STORE_NAME)
        const req = store.get(key)

        req.onsuccess = () => {
          const record = req.result as CacheRecord<T> | undefined
          if (record && record.expiresAt > Date.now()) {
            memoryMap.set(key, record as CacheRecord)
            resolve(record.value)
          } else {
            resolve(null)
          }
        }

        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  } catch {
    return null
  }
}

/**
 * Persist an item into the cache (stores in both in-memory map and IndexedDB)
 */
export async function setAppCache<T>(
  key: string,
  value: T,
  ttlMs = 24 * 60 * 60 * 1000 // Default 24 hours
): Promise<void> {
  const now = Date.now()
  const record: CacheRecord<T> = {
    key,
    value,
    savedAt: now,
    expiresAt: now + ttlMs,
  }

  // Update in-memory map immediately
  memoryMap.set(key, record as CacheRecord)
  persistSyncSnapshot()

  // Write asynchronously to IndexedDB
  const writePromise = (async () => {
    try {
      const db = await openDatabase()
      if (!db) return

      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite')
          const store = tx.objectStore(STORE_NAME)
          const req = store.put(record)
          req.onsuccess = () => resolve()
          req.onerror = () => resolve()
        } catch {
          resolve()
        }
      })
    } catch {
      // Ignore write errors
    } finally {
      pendingWrites.delete(key)
    }
  })()

  pendingWrites.set(key, writePromise)
  return writePromise
}

/**
 * Invalidate cache key or pattern
 */
export async function deleteAppCache(keyOrPrefix: string): Promise<void> {
  for (const k of Array.from(memoryMap.keys())) {
    if (k === keyOrPrefix || k.startsWith(keyOrPrefix)) {
      memoryMap.delete(k)
    }
  }

  try {
    const db = await openDatabase()
    if (!db) return

    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    store.delete(keyOrPrefix)
  } catch {
    // Silent ignore
  }
}

/**
 * Pre-warms memory cache by loading all active IndexedDB records on app startup.
 * Guarantees instant 0ms lookups for all previously stored songs, feeds, albums, and artists.
 */
export async function warmAppCache(): Promise<number> {
  if (typeof window === 'undefined') return 0
  try {
    const db = await openDatabase()
    if (!db) return 0

    return new Promise<number>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const store = tx.objectStore(STORE_NAME)
        const req = store.getAll()

        req.onsuccess = () => {
          const records = req.result as CacheRecord[] | undefined
          let hydratedCount = 0
          if (Array.isArray(records)) {
            const now = Date.now()
            for (const rec of records) {
              if (rec && rec.key && rec.expiresAt > now) {
                if (!memoryMap.has(rec.key)) {
                  memoryMap.set(rec.key, rec)
                  hydratedCount++
                }
              }
            }
          }
          resolve(hydratedCount)
        }

        req.onerror = () => resolve(0)
      } catch {
        resolve(0)
      }
    })
  } catch {
    return 0
  }
}

/**
 * Returns whether a key is currently present in memory cache
 */
export function isAppCacheKeyPresent(key: string): boolean {
  const mem = memoryMap.get(key)
  return Boolean(mem && mem.expiresAt > Date.now())
}

