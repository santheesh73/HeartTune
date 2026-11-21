import type { Song } from '../types'
import type { DownloadMetadata } from '../types'
import { supabase } from '../lib/supabase'
import { auditLog } from '../lib/monitoring'
import { buildSongRecord } from './songRecord'
import { assertNoSupabaseError, requireSupabase, isOffline, isLocalOrAnonymousUser, isOfflineError } from './serviceUtils'
import { addToSyncQueue } from './syncService'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'

const DOWNLOADS_CACHE_PREFIX = 'hearttune_downloads_meta:'

function getDownloadsCacheKey(userId: string) {
  return `${DOWNLOADS_CACHE_PREFIX}${userId}`
}

function parseDurationValue(val: unknown): number | null {
  if (val == null) return null
  const num = Number(val)
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null
}

export async function saveDownloadMetadata(userId: string, song: Song, skipQueue = false) {
  const record = buildSongRecord(song)
  const durationNum = parseDurationValue(record.duration ?? song.duration)
  const durationStr = durationNum != null ? String(durationNum) : null

  // 1. Immediately cache metadata locally so downloads are resilient to network issues
  const cacheKey = getDownloadsCacheKey(userId)
  const cached = readOfflineCache<DownloadMetadata[]>(cacheKey, [])
  const filtered = cached.filter((item) => item.song_id !== (record.song_id || song.id))
  const newCachedEntry: DownloadMetadata = {
    id: record.song_id || song.id,
    user_id: userId,
    song_id: record.song_id || song.id,
    song_title: record.song_title,
    artist_name: record.artist_name,
    album_name: record.album_name || null,
    image_url: record.image_url || null,
    audio_url: record.audio_url || null,
    duration: durationStr || '0',
    downloaded_at: new Date().toISOString(),
  }
  writeOfflineCache(cacheKey, [newCachedEntry, ...filtered])

  if (isLocalOrAnonymousUser(userId) || !supabase) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('hearttune:recommendations-invalidate'))
    }
    return
  }

  if (isOffline() && !skipQueue) {
    addToSyncQueue({ type: 'download_metadata', userId, payload: song })
    return
  }

  try {
    const client = requireSupabase(supabase)

    // Remove any existing record for this song
    await client
      .from('downloads')
      .delete()
      .eq('user_id', userId)
      .eq('song_id', record.song_id)

    // Supabase public.downloads has duration as integer, formatted cleanly as integer string or null
    const insertPayload = {
      user_id: userId,
      song_id: record.song_id,
      song_title: record.song_title,
      artist_name: record.artist_name,
      album_name: record.album_name || null,
      image_url: record.image_url || null,
      audio_url: record.audio_url || null,
      duration: durationStr,
      downloaded_at: new Date().toISOString(),
    }

    let { error } = await client.from('downloads').insert(insertPayload)

    // Fallback: If duration column fails or has any type constraint, retry without duration
    if (error) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { duration: _, ...legacyPayload } = insertPayload
      const retry = await client.from('downloads').insert(legacyPayload)
      if (!retry.error) {
        error = null
      } else {
        error = retry.error
      }
    }

    assertNoSupabaseError(error, 'Unable to save download metadata')
    await auditLog('download_activity', { action: 'save', songId: song.id })
  } catch (err: unknown) {
    if (!skipQueue && !isOfflineError(err)) {
      addToSyncQueue({ type: 'download_metadata', userId, payload: song })
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hearttune:recommendations-invalidate'))
  }
}

export async function getDownloads(userId: string): Promise<DownloadMetadata[]> {
  const cacheKey = getDownloadsCacheKey(userId)

  const dedupeCached = (items: DownloadMetadata[]): DownloadMetadata[] => {
    const seen = new Set<string>()
    return (items || []).filter((item) => {
      if (!item || !item.song_id) return false
      const key = String(item.song_id).trim()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  if (isLocalOrAnonymousUser(userId) || !supabase) {
    return dedupeCached(readOfflineCache<DownloadMetadata[]>(cacheKey, []))
  }

  if (isOffline()) {
    return dedupeCached(readOfflineCache<DownloadMetadata[]>(cacheKey, []))
  }

  try {
    const client = requireSupabase(supabase)
    let { data, error } = await client
      .from('downloads')
      .select('id, user_id, song_id, song_title, artist_name, album_name, image_url, audio_url, duration, downloaded_at')
      .eq('user_id', userId)
      .order('downloaded_at', { ascending: false })

    // Fallback: If duration column query fails, select without it
    if (error) {
      const retry = await client
        .from('downloads')
        .select('id, user_id, song_id, song_title, artist_name, album_name, image_url, audio_url, downloaded_at')
        .eq('user_id', userId)
        .order('downloaded_at', { ascending: false })
      if (!retry.error && retry.data) {
        data = retry.data as typeof data
        error = null
      }
    }

    if (!error && data) {
      const seen = new Set<string>()
      const uniqueItems: typeof data = []
      for (const item of data) {
        if (!item.song_id) continue
        const key = String(item.song_id).trim()
        if (!seen.has(key)) {
          seen.add(key)
          uniqueItems.push(item)
        }
      }

      const normalized: DownloadMetadata[] = uniqueItems.map((item) => ({
        ...item,
        id: String(item.id),
        duration: item.duration != null ? String(item.duration) : undefined,
      }))
      writeOfflineCache(cacheKey, normalized)
      return normalized
    }

    return dedupeCached(readOfflineCache<DownloadMetadata[]>(cacheKey, []))
  } catch {
    return dedupeCached(readOfflineCache<DownloadMetadata[]>(cacheKey, []))
  }
}

export async function removeDownloadMetadata(userId: string, songId: string, skipQueue = false) {
  const cacheKey = getDownloadsCacheKey(userId)
  const cached = readOfflineCache<DownloadMetadata[]>(cacheKey, [])
  const filtered = cached.filter((item) => item.song_id !== songId)
  writeOfflineCache(cacheKey, filtered)

  if (isLocalOrAnonymousUser(userId) || !supabase) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('hearttune:recommendations-invalidate'))
    }
    return
  }

  if (isOffline() && !skipQueue) {
    addToSyncQueue({ type: 'remove_download_metadata', userId, payload: { id: songId } })
    return
  }

  try {
    const client = requireSupabase(supabase)
    const { error } = await client
      .from('downloads')
      .delete()
      .eq('user_id', userId)
      .eq('song_id', songId)

    assertNoSupabaseError(error, 'Unable to remove download metadata')
    await auditLog('download_activity', { action: 'remove', songId })
  } catch (err: unknown) {
    if (!skipQueue && !isOfflineError(err)) {
      addToSyncQueue({ type: 'remove_download_metadata', userId, payload: { id: songId } })
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hearttune:recommendations-invalidate'))
  }
}
