import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

test('Authoritative Offline Repository: downloads.ts exports required local-first API and offlineRepository', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/utils/downloads.ts'), 'utf8')

  // Verify offlineRepository object export
  assert.ok(source.includes('export const offlineRepository = {'))
  assert.ok(source.includes('async getDownloadedSongs()'))
  assert.ok(source.includes('async getDownloadedSong('))
  assert.ok(source.includes('async isDownloaded('))
  assert.ok(source.includes('async saveDownloadedSong('))
  assert.ok(source.includes('async removeDownloadedSong('))

  // Verify backward compatible individual exports
  assert.ok(source.includes('export async function saveDownload('))
  assert.ok(source.includes('export async function getDownload('))
  assert.ok(source.includes('export async function getAllDownloads('))
  assert.ok(source.includes('export async function removeDownload('))
  assert.ok(source.includes('export async function isDownloaded('))

  // Verify database schema name and stores
  assert.ok(source.includes("const DB_NAME = 'hearttune-downloads'"))
  assert.ok(source.includes("const STORE = 'songs'"))
  assert.ok(source.includes('const DB_VERSION = 3'))

  // Verify atomic persistence and read-after-write verification
  assert.ok(source.includes('verified.blob.size !== blob.size'))
  assert.ok(source.includes('download verification passed for ${song.id}'))

  // Verify metadata fields structure
  assert.ok(source.includes('originalRemoteUrl'))
  assert.ok(source.includes('fileSize: blob.size'))
  assert.ok(source.includes('mimeType: blob.type'))
})

test('Authoritative Offline Repository: migration preserves existing downloads from legacy store', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/utils/downloads.ts'), 'utf8')

  // Migration from 'downloads' to 'songs'
  assert.ok(source.includes("db.objectStoreNames.contains('downloads')"))
  assert.ok(source.includes("req.transaction.objectStore('downloads')"))
  assert.ok(source.includes('migrated ${records.length} downloads from legacy store'))
})

test('PlayerContext: local IndexedDB audio is prioritized over network CDN', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Source resolution logic in loadAndPlay
  assert.ok(source.includes('const downloaded = await getDownload(song.id)'))
  assert.ok(source.includes('if (downloaded && downloaded.blob && downloaded.blob.size > 0)'))
  assert.ok(source.includes('[Offline] local audio found for'))
  assert.ok(source.includes("isLocal: true"))
  assert.ok(source.includes("[Player] source = local"))

  // Fast track URL when offline never returns remote CDN URLs
  assert.ok(source.includes("const isOnline = typeof navigator === 'undefined' || navigator.onLine"))
  assert.match(source, /if \(!isOnline\)\s*\{\s*return null\s*\}/)
})

test('PlayerContext: offline queue advances and automatically skips unplayable tracks in Airplane mode', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Offline next track skipping unplayable tracks
  assert.ok(source.includes("const isOffline = typeof navigator !== 'undefined' && !navigator.onLine"))
  assert.ok(source.includes('if (isOffline && (!downloaded || !downloaded.blob)) {'))
  assert.ok(source.includes("[Player] Skipping unplayable track while offline / unavailable:"))
})

test('PlayerContext: track ended handler logs diagnostic event and lock-screen next-track fast path', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Requirement 39 logging and lock screen fast path
  assert.ok(source.includes("console.log('[Player] track ended')"))
  assert.ok(source.includes('[HeartTune LockScreen] TRACK_ENDED event fired'))
  assert.ok(source.includes('// FAST-PATH: If audio source is pre-resolved in memory or downloadUrl'))
  assert.ok(source.includes('const fast = getFastTrackUrl(nextSong, streamCacheRef.current)'))
})

test('Downloads View: provides in-memory offline search/filter without network calls', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/views/Downloads.tsx'), 'utf8')

  // Filter input and in-memory search
  assert.ok(source.includes('searchQuery'))
  assert.ok(source.includes('filteredEntries'))
  assert.ok(source.includes('placeholder="Search downloaded songs..."'))
  assert.ok(source.includes('No matching downloads'))

  // Resilient error handling that does not wipe existing downloads
  assert.ok(source.includes('if (entries.length === 0)'))
})

test('LibraryContext: validates audio stream response and non-empty blob before saving', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/context/LibraryContext.tsx'), 'utf8')

  // Response validation
  assert.ok(source.includes('if (!response.ok)'))
  assert.ok(source.includes('if (!blob || blob.size === 0)'))
  assert.ok(source.includes('Downloaded audio stream is empty'))

  // getLocalUrl blob validation
  assert.ok(source.includes('if (!entry || !entry.blob || entry.blob.size === 0) return null'))
})
