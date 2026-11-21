import type { Song, Album } from '../types'
import type { LyricsData } from '../api/lyrics'
import { resizeArtworkUrl, mirrorArtworkUrl } from '../lib/utils/artwork'
import { getArtistNames, getBestAudioUrl } from '../api/saavn'

const DB_NAME = 'hearttune-downloads'
const STORE = 'songs'
const DB_VERSION = 3

function logOffline(action: string, ...args: unknown[]) {
  if (action.includes('error') || process.env.NEXT_PUBLIC_DEBUG_OFFLINE === 'true') {
    console.warn(`[Offline] ${action}`, ...args)
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this environment'))
      return
    }

    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onerror = () => {
      logOffline('storage error', req.error)
      reject(req.error)
    }
    req.onsuccess = () => {
      resolve(req.result)
    }
    req.onupgradeneeded = (event) => {
      const db = req.result
      const oldVersion = event.oldVersion

      // 1. Primary song store
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' })
      }
      // 2. Artwork blob store
      if (!db.objectStoreNames.contains('artwork')) {
        db.createObjectStore('artwork', { keyPath: 'url' })
      }

      // 3. Migration: if an older store named 'downloads' existed, copy records into 'songs'
      if (db.objectStoreNames.contains('downloads') && req.transaction) {
        try {
          const oldStore = req.transaction.objectStore('downloads')
          const targetStore = req.transaction.objectStore(STORE)
          const getAllReq = oldStore.getAll()
          getAllReq.onsuccess = () => {
            const records = getAllReq.result || []
            for (const r of records) {
              if (r && r.id) {
                targetStore.put(r)
              }
            }
            logOffline(`migrated ${records.length} downloads from legacy store (from version ${oldVersion})`)
          }
        } catch (migErr) {
          logOffline('migration notice:', migErr)
        }
      }

      logOffline(`storage initialized (version ${DB_VERSION})`)
    }
  })
}

export interface DownloadedEntry {
  id: string
  songId: string
  title: string
  artist: string
  album?: string
  duration: number
  originalRemoteUrl?: string
  downloadedAt: number
  fileSize: number
  mimeType: string
  version: string
  playbackPosition?: number
  cacheVersion?: string
  song: Song
  blob: Blob
  artworkBlob?: Blob
  lyrics?: LyricsData | null
}

export interface StoredDownloadRecord {
  id: string
  songId?: string
  title?: string
  artist?: string
  album?: string
  duration?: number
  originalRemoteUrl?: string
  downloadedAt: number
  fileSize?: number
  mimeType?: string
  version?: string
  playbackPosition?: number
  cacheVersion?: string
  song: Song
  blob: Blob
  artworkBlob?: Blob
  lyrics?: LyricsData | null
}

/**
 * Fast binary parser for MP4/M4A duration from 'mvhd' atom
 */
export function parseMp4Duration(buffer: ArrayBuffer): number | null {
  const bytes = new Uint8Array(buffer)
  const len = bytes.length
  if (len < 32) return null
  const view = new DataView(buffer)

  for (let i = 0; i <= len - 32; i++) {
    // 0x6d, 0x76, 0x68, 0x64 = 'm', 'v', 'h', 'd'
    if (
      bytes[i] === 0x6d &&
      bytes[i + 1] === 0x76 &&
      bytes[i + 2] === 0x68 &&
      bytes[i + 3] === 0x64
    ) {
      const version = bytes[i + 4]
      let timescale = 0
      let duration = 0

      if (version === 0) {
        timescale = view.getUint32(i + 16, false)
        duration = view.getUint32(i + 20, false)
      } else if (version === 1) {
        timescale = view.getUint32(i + 24, false)
        const durHigh = view.getUint32(i + 28, false)
        const durLow = view.getUint32(i + 32, false)
        duration = durHigh * 4294967296 + durLow
      }

      if (timescale > 0 && duration > 0) {
        const secs = Math.round(duration / timescale)
        if (secs > 0 && secs < 86400) {
          return secs
        }
      }
    }
  }
  return null
}

/**
 * Fast binary parser for MP3 ID3v2 'TLEN' frame
 */
export function parseId3Duration(buffer: ArrayBuffer): number | null {
  const bytes = new Uint8Array(buffer)
  const len = bytes.length
  if (len < 16) return null
  const view = new DataView(buffer)

  const scanLimit = Math.min(len - 16, 131072)
  for (let i = 0; i <= scanLimit; i++) {
    // 0x54, 0x4c, 0x45, 0x4e = 'T', 'L', 'E', 'N'
    if (
      bytes[i] === 0x54 &&
      bytes[i + 1] === 0x4c &&
      bytes[i + 2] === 0x45 &&
      bytes[i + 3] === 0x4e
    ) {
      const frameSize = view.getUint32(i + 4, false)
      if (frameSize > 1 && frameSize < 64 && i + 10 + frameSize <= len) {
        let str = ''
        for (let k = i + 10; k < i + 10 + frameSize; k++) {
          const code = bytes[k]
          if (code >= 48 && code <= 57) {
            str += String.fromCharCode(code)
          }
        }
        const ms = parseInt(str, 10)
        if (!isNaN(ms) && ms > 0) {
          const secs = Math.round(ms / 1000)
          if (secs > 0 && secs < 86400) return secs
        }
      }
    }
  }
  return null
}

export function parseAudioDurationFromBytes(buffer: ArrayBuffer): number | null {
  return parseMp4Duration(buffer) || parseId3Duration(buffer)
}

function probeWithHtmlAudio(blob: Blob): Promise<number> {
  if (typeof window === 'undefined') return Promise.resolve(0)
  return new Promise((resolve) => {
    try {
      const mime = blob.type && blob.type.startsWith('audio/') ? blob.type : 'audio/mp4'
      const typedBlob = blob.type ? blob : new Blob([blob], { type: mime })
      const url = URL.createObjectURL(typedBlob)
      const audio = new Audio()
      audio.preload = 'metadata'
      audio.muted = true

      let settled = false
      const finish = (val: number) => {
        if (settled) return
        settled = true
        URL.revokeObjectURL(url)
        audio.removeAttribute('src')
        try {
          audio.load()
        } catch {
          // ignore
        }
        resolve(val)
      }

      const check = () => {
        const d = Math.round(audio.duration)
        if (Number.isFinite(d) && d > 0) {
          finish(d)
        }
      }

      audio.onloadedmetadata = check
      audio.ondurationchange = check
      audio.oncanplay = check
      audio.oncanplaythrough = check
      audio.onerror = () => finish(0)
      setTimeout(() => finish(0), 3000)

      audio.src = url
      try {
        audio.load()
      } catch {
        // ignore
      }
    } catch {
      resolve(0)
    }
  })
}

export async function getAudioDurationFromBlob(blob: Blob): Promise<number> {
  if (!blob || blob.size === 0) return 0

  // 1. FAST-PATH: Binary scan of the first 262KB (covers standard faststart MP4 and ID3 tags in <1ms)
  try {
    const headSlice = blob.slice(0, Math.min(blob.size, 262144))
    const headBuf = await headSlice.arrayBuffer()
    const headDur = parseAudioDurationFromBytes(headBuf)
    if (headDur && headDur > 0) {
      return headDur
    }

    // If MP4 container placed 'moov' atom at the end (faststart not applied), scan the last 512KB
    if (blob.size > 262144) {
      const tailSlice = blob.slice(Math.max(0, blob.size - 524288))
      const tailBuf = await tailSlice.arrayBuffer()
      const tailDur = parseMp4Duration(tailBuf)
      if (tailDur && tailDur > 0) {
        return tailDur
      }
    }
  } catch {
    // Continue to browser fallback
  }

  // 2. Browser HTML5 Audio fallback
  try {
    const htmlDur = await probeWithHtmlAudio(blob)
    if (htmlDur > 0) return htmlDur
  } catch {
    // Continue to Web Audio fallback
  }

  // 3. Browser Web Audio API decodeAudioData fallback
  if (typeof window !== 'undefined') {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (AudioCtx) {
        const ctx = new AudioCtx()
        try {
          const slice = blob.slice(0, Math.min(blob.size, 2097152))
          const buf = await slice.arrayBuffer()
          const audioBuffer = await ctx.decodeAudioData(buf)
          if (audioBuffer && Number.isFinite(audioBuffer.duration) && audioBuffer.duration > 0) {
            return Math.round(audioBuffer.duration)
          }
        } finally {
          if (ctx.state !== 'closed') {
            void ctx.close()
          }
        }
      }
    } catch {
      // Fallback exhausted
    }
  }

  return 0
}

function normalizeDownloadedEntry(record: StoredDownloadRecord): DownloadedEntry {
  const song = record.song || ({} as Song)
  const id = record.id || song.id || ''
  const title = record.title || song.name || 'Unknown Track'
  const artist = record.artist || getArtistNames(song) || 'Unknown Artist'
  const album = record.album || song.album?.name || undefined
  const rawDuration = record.duration ?? song.duration ?? 0
  const duration = Number(rawDuration) || 0
  const originalRemoteUrl = record.originalRemoteUrl || getBestAudioUrl(song) || ''
  const fileSize = record.fileSize || (record.blob ? record.blob.size : 0)
  const mimeType = record.mimeType || (record.blob ? record.blob.type : 'audio/mp4')
  const version = record.version || 'v1'

  return {
    ...record,
    id,
    songId: record.songId || id,
    title,
    artist,
    album,
    duration,
    originalRemoteUrl,
    fileSize,
    mimeType,
    version,
    song: {
      ...song,
      duration: duration > 0 ? duration : Number(song.duration) || 0,
    },
    blob: record.blob,
  }
}

/**
 * Authoritative Offline Repository for HeartTune
 */
export const offlineRepository = {
  async getDownloadedSongs(): Promise<DownloadedEntry[]> {
    try {
      const db = await openDb()
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly')
        const req = tx.objectStore(STORE).getAll()
        req.onsuccess = async () => {
          const rawEntries = (req.result as StoredDownloadRecord[]) || []
          const entries = rawEntries
            .filter((e) => Boolean(e && e.id && e.blob && e.blob.size > 0))
            .map(normalizeDownloadedEntry)
            .sort((a, b) => b.downloadedAt - a.downloadedAt)

          for (const entry of entries) {
            if (entry.song?.image) {
              entry.song.image = entry.song.image.map((img) => ({
                ...img,
                url: resizeArtworkUrl(img.url, img.quality),
              }))
            }
          }

          // If any entries have duration <= 0, probe audio blobs and await resolution
          const missingDurEntries = entries.filter((e) => !e.duration || e.duration <= 0)
          if (missingDurEntries.length > 0) {
            try {
              await Promise.race([
                Promise.all(
                  missingDurEntries.map(async (entry) => {
                    if (entry.blob) {
                      const probed = await getAudioDurationFromBlob(entry.blob)
                      if (probed > 0) {
                        entry.duration = probed
                        if (entry.song) entry.song.duration = probed
                        try {
                          const writeTx = db.transaction(STORE, 'readwrite')
                          const store = writeTx.objectStore(STORE)
                          const getReq = store.get(entry.id)
                          getReq.onsuccess = () => {
                            const rec = getReq.result as StoredDownloadRecord | undefined
                            if (rec) {
                              rec.duration = probed
                              if (rec.song) rec.song.duration = probed
                              store.put(rec)
                            }
                          }
                        } catch {
                          // Non-critical background save
                        }
                      }
                    }
                  })
                ),
                new Promise((r) => setTimeout(r, 2500)),
              ])
            } catch {
              // Ignore probing failure
            }
          }

          logOffline('downloaded metadata loaded', { count: entries.length })
          void syncArtworkStore(db, entries)
          resolve(entries)
        }
        req.onerror = () => {
          logOffline('storage error loading downloads', req.error)
          reject(req.error)
        }
      })
    } catch (err) {
      logOffline('storage error:', err)
      return []
    }
  },

  async getDownloadedSong(songId: string): Promise<DownloadedEntry | null> {
    if (!songId) return null
    logOffline(`checking song ${songId}`)
    try {
      const db = await openDb()
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly')
        const req = tx.objectStore(STORE).get(songId)
        req.onsuccess = async () => {
          const res = req.result as StoredDownloadRecord | undefined
          if (res && res.blob && res.blob.size > 0) {
            logOffline(`local audio found for ${songId} (${res.blob.size} bytes)`)
            const entry = normalizeDownloadedEntry(res)
            if ((!entry.duration || entry.duration <= 0) && entry.blob) {
              const probed = await getAudioDurationFromBlob(entry.blob)
              if (probed > 0) {
                entry.duration = probed
                if (entry.song) entry.song.duration = probed
                try {
                  const writeTx = db.transaction(STORE, 'readwrite')
                  const store = writeTx.objectStore(STORE)
                  res.duration = probed
                  if (res.song) res.song.duration = probed
                  store.put(res)
                } catch {
                  // Non-critical background save
                }
              }
            }
            resolve(entry)
          } else {
            logOffline(`local audio missing for ${songId}`)
            resolve(null)
          }
        }
        req.onerror = () => {
          logOffline('storage error getting download', req.error)
          reject(req.error)
        }
      })
    } catch (err) {
      logOffline('storage error getting download:', err)
      return null
    }
  },

  async isDownloaded(songId: string): Promise<boolean> {
    if (!songId) return false
    const entry = await this.getDownloadedSong(songId)
    return Boolean(entry && entry.blob && entry.blob.size > 0)
  },

  async getLocalAudio(songId: string): Promise<Blob | null> {
    const entry = await this.getDownloadedSong(songId)
    return entry?.blob || null
  },

  async hasLocalAudio(songId: string): Promise<boolean> {
    return this.isDownloaded(songId)
  },

  async saveDownloadedSong(
    song: Song,
    blob: Blob,
    artworkBlob?: Blob,
    lyrics?: LyricsData | null
  ): Promise<void> {
    if (!song || !song.id) {
      throw new Error('Cannot save download: song must have an ID')
    }
    if (!blob || blob.size === 0) {
      throw new Error('Cannot save download: audio blob is empty or invalid')
    }

    logOffline(`download started for ${song.name || song.id}`)
    const db = await openDb()

    let finalDuration = Number(song.duration) || 0
    if ((!finalDuration || finalDuration <= 0) && blob && typeof window !== 'undefined') {
      try {
        finalDuration = await getAudioDurationFromBlob(blob)
      } catch {
        finalDuration = 0
      }
    }

    const resolvedSong: Song = {
      ...song,
      duration: finalDuration > 0 ? finalDuration : Number(song.duration) || 0,
    }

    const record: StoredDownloadRecord = {
      id: song.id,
      songId: song.id,
      title: song.name || 'Unknown Track',
      artist: getArtistNames(song) || 'Unknown Artist',
      album: song.album?.name || undefined,
      duration: finalDuration,
      originalRemoteUrl: getBestAudioUrl(song) || '',
      fileSize: blob.size,
      mimeType: blob.type || 'audio/mp4',
      version: 'v1',
      song: resolvedSong,
      blob,
      artworkBlob,
      lyrics,
      downloadedAt: Date.now(),
      playbackPosition: 0,
      cacheVersion: 'v4',
    }

    // 0. Pre-flight storage quota check to prevent QuotaExceededError crashes
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
      try {
        const estimate = await navigator.storage.estimate()
        if (estimate.quota && estimate.usage) {
          const remaining = estimate.quota - estimate.usage
          const required = (blob.size || 0) + 10 * 1024 * 1024
          if (remaining < required) {
            logOffline(`Storage quota low: remaining=${remaining}, required=${required}`)
            throw new Error(`Insufficient storage space to download track (Available: ${Math.max(0, Math.round(remaining / 1024 / 1024))} MB)`)
          }
        }
      } catch (quotaErr) {
        if (quotaErr instanceof Error && quotaErr.message.includes('Insufficient storage space')) {
          throw quotaErr
        }
      }
    }

    // 1. Transactionally put into songs store
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(record)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })

    logOffline(`download persisted for ${song.id}`)

    // 2. Read-after-write verification
    const verified = await new Promise<StoredDownloadRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(song.id)
      req.onsuccess = () => resolve(req.result || null)
      req.onerror = () => reject(tx.error)
    })

    if (!verified || !verified.blob || verified.blob.size !== blob.size) {
      logOffline(`download verification failed for ${song.id}`)
      // Rollback bad entry
      await this.removeDownloadedSong(song.id)
      throw new Error(`Persisted audio verification failed for track ${song.id}`)
    }

    logOffline(`download verification passed for ${song.id} (${verified.blob.size} bytes)`)

    // 3. Persist artwork blob into artwork store if provided
    if (artworkBlob && artworkBlob.size > 0) {
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('artwork', 'readwrite')
          const artworkStore = tx.objectStore('artwork')

          const urlsToStore = new Set<string>()
          urlsToStore.add(`song:${song.id}`)

          if (song.image && song.image.length > 0) {
            song.image.forEach((img) => {
              if (img.url) {
                urlsToStore.add(img.url)
                for (const s of ['500x500', '150x150', '50x50']) {
                  const r = resizeArtworkUrl(img.url, s)
                  if (r) urlsToStore.add(r)
                  const m = mirrorArtworkUrl(r || img.url, s)
                  if (m) urlsToStore.add(m)
                }
              }
            })
          }

          urlsToStore.forEach((u) => {
            artworkStore.put({ url: u, blob: artworkBlob })
          })

          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      } catch (artErr) {
        logOffline('artwork persistence notice:', artErr)
      }
    }
  },

  async removeDownloadedSong(songId: string): Promise<void> {
    logOffline(`deleting download: ${songId}`)
    const db = await openDb()

    // 1. Delete from songs store
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(songId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })

    // 2. Remove artwork alias for this song
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('artwork', 'readwrite')
        tx.objectStore('artwork').delete(`song:${songId}`)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    } catch {
      // Ignore artwork deletion error
    }
  },

  async clearDownloadedSongs(): Promise<void> {
    logOffline('clearing all downloads')
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).clear()
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  },

  async getArtworkBlob(url: string, songId?: string): Promise<Blob | null> {
    if (!url && !songId) return null
    try {
      const db = await openDb()

      // 0. If songId provided, check artwork store by song ID and song entry directly
      if (songId) {
        const songBlob = await new Promise<Blob | null>((resolve) => {
          const tx = db.transaction('artwork', 'readonly')
          const req = tx.objectStore('artwork').get(`song:${songId}`)
          req.onsuccess = () => resolve(req.result ? req.result.blob : null)
          req.onerror = () => resolve(null)
        })
        if (songBlob) return songBlob

        const entry = await new Promise<StoredDownloadRecord | null>((resolve) => {
          const tx = db.transaction(STORE, 'readonly')
          const req = tx.objectStore(STORE).get(songId)
          req.onsuccess = () => resolve(req.result || null)
          req.onerror = () => resolve(null)
        })
        if (entry?.artworkBlob) return entry.artworkBlob
      }

      if (!url) return null

      // 1. Direct query in artwork store
      const directBlob = await new Promise<Blob | null>((resolve) => {
        const tx = db.transaction('artwork', 'readonly')
        const req = tx.objectStore('artwork').get(url)
        req.onsuccess = () => resolve(req.result ? req.result.blob : null)
        req.onerror = () => resolve(null)
      })
      if (directBlob) return directBlob

      // 2. Query size and mirror variants in artwork store
      const variants = new Set<string>()
      for (const size of ['500x500', '150x150', '50x50']) {
        const resized = resizeArtworkUrl(url, size)
        if (resized && resized !== url) variants.add(resized)
        const mirrored = mirrorArtworkUrl(resized || url, size)
        if (mirrored && mirrored !== url) variants.add(mirrored)
      }

      for (const variantUrl of variants) {
        const variantBlob = await new Promise<Blob | null>((resolve) => {
          const tx = db.transaction('artwork', 'readonly')
          const req = tx.objectStore('artwork').get(variantUrl)
          req.onsuccess = () => resolve(req.result ? req.result.blob : null)
          req.onerror = () => resolve(null)
        })
        if (variantBlob) return variantBlob
      }

      // 3. Query CacheStorage ('hearttune-images-v3')
      if (typeof window !== 'undefined' && 'caches' in window) {
        try {
          const cache = await window.caches.open('hearttune-images-v3')
          const match = await cache.match(url)
          if (match) return await match.blob()

          for (const variantUrl of variants) {
            const vMatch = await cache.match(variantUrl)
            if (vMatch) return await vMatch.blob()
          }
        } catch {
          // Cache match failed
        }
      }

      return null
    } catch {
      return null
    }
  },

  async searchDownloadedSongs(query: string): Promise<{ songs: Song[]; albums: Album[] }> {
    const q = query.toLowerCase().trim()
    if (!q) return { songs: [], albums: [] }

    const downloads = await this.getDownloadedSongs()
    const matchedSongs: Song[] = []
    const matchedAlbumsMap = new Map<string, Album>()

    for (const entry of downloads) {
      const song = entry.song
      const nameMatch = song.name?.toLowerCase().includes(q)
      const albumMatch = song.album?.name?.toLowerCase().includes(q)
      const artistMatch = song.artists?.primary?.some((a) =>
        (typeof a === 'string' ? a : a.name)?.toLowerCase().includes(q)
      )

      if (nameMatch || albumMatch || artistMatch) {
        matchedSongs.push(song)

        if (song.album?.id) {
          if (!matchedAlbumsMap.has(song.album.id)) {
            matchedAlbumsMap.set(song.album.id, {
              id: song.album.id,
              name: song.album.name,
              artists: { primary: song.artists?.primary || [] },
              image: song.image,
              songCount: 1,
              songs: [song],
            })
          } else {
            const alb = matchedAlbumsMap.get(song.album.id)!
            alb.songs?.push(song)
            alb.songCount = (alb.songCount || 0) + 1
          }
        }
      }
    }

    return {
      songs: matchedSongs,
      albums: Array.from(matchedAlbumsMap.values()),
    }
  },
}

// Top-level exported wrappers for backward compatibility with all existing consumers
export async function saveDownload(
  song: Song,
  blob: Blob,
  artworkBlob?: Blob,
  lyrics?: LyricsData | null
) {
  return offlineRepository.saveDownloadedSong(song, blob, artworkBlob, lyrics)
}

export async function getDownload(id: string): Promise<DownloadedEntry | null> {
  return offlineRepository.getDownloadedSong(id)
}

export async function getAllDownloads(): Promise<DownloadedEntry[]> {
  return offlineRepository.getDownloadedSongs()
}

export async function isDownloaded(id: string): Promise<boolean> {
  return offlineRepository.isDownloaded(id)
}

export async function removeDownload(id: string) {
  return offlineRepository.removeDownloadedSong(id)
}

export async function clearAllDownloads() {
  return offlineRepository.clearDownloadedSongs()
}

export async function getArtworkBlob(url: string, songId?: string): Promise<Blob | null> {
  return offlineRepository.getArtworkBlob(url, songId)
}

export async function searchDownloadedContent(query: string) {
  return offlineRepository.searchDownloadedSongs(query)
}

export async function updatePlaybackPosition(id: string, position: number) {
  try {
    const db = await openDb()
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      const req = store.get(id)
      req.onsuccess = () => {
        const entry = req.result as StoredDownloadRecord | undefined
        if (entry) {
          entry.playbackPosition = position
          store.put(entry)
        }
        resolve()
      }
      req.onerror = () => reject(req.error)
    })
  } catch (err) {
    console.warn('Failed to update playback position in local DB', err)
  }
}

export async function updateDownloadDuration(id: string, duration: number) {
  if (!id || !duration || duration <= 0) return
  try {
    const db = await openDb()
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      const req = store.get(id)
      req.onsuccess = () => {
        const entry = req.result as StoredDownloadRecord | undefined
        if (entry) {
          entry.duration = duration
          if (entry.song) entry.song.duration = duration
          store.put(entry)
        }
        resolve()
      }
      req.onerror = () => reject(req.error)
    })
  } catch (err) {
    console.warn('Failed to update download duration in local DB', err)
  }
}

async function syncArtworkStore(db: IDBDatabase, entries: DownloadedEntry[]) {
  try {
    const entriesWithArtwork = entries.filter((e) => e.artworkBlob)
    if (!entriesWithArtwork.length) return

    if (typeof window !== 'undefined') {
      import('../components/ArtworkImage')
        .then(({ registerLocalArtworkBlobUrl }) => {
          for (const entry of entriesWithArtwork) {
            if (entry.artworkBlob) {
              registerLocalArtworkBlobUrl(entry.id, URL.createObjectURL(entry.artworkBlob))
            }
          }
        })
        .catch(() => {})
    }

    const tx = db.transaction('artwork', 'readwrite')
    const artworkStore = tx.objectStore('artwork')

    for (const entry of entriesWithArtwork) {
      if (!entry.artworkBlob) continue
      artworkStore.put({ url: `song:${entry.id}`, blob: entry.artworkBlob })
      if (entry.song?.image) {
        for (const img of entry.song.image) {
          if (img.url) {
            artworkStore.put({ url: img.url, blob: entry.artworkBlob })
            for (const s of ['500x500', '150x150', '50x50']) {
              const r = resizeArtworkUrl(img.url, s)
              if (r) artworkStore.put({ url: r, blob: entry.artworkBlob })
            }
          }
        }
      }
    }
  } catch {
    // Non-critical background sync
  }
}

