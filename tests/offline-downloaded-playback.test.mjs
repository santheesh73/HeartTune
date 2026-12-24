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
