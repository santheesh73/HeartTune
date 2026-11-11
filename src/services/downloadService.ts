import type { Song } from '../types'
import type { DownloadMetadata } from '../types'
import { supabase } from '../lib/supabase'
import { auditLog } from '../lib/monitoring'
import { buildSongRecord } from './songRecord'
import { assertNoSupabaseError, requireSupabase, isOffline, isLocalOrAnonymousUser } from './serviceUtils'
import { addToSyncQueue } from './syncService'

export async function saveDownloadMetadata(userId: string, song: Song, skipQueue = false) {
  if (isLocalOrAnonymousUser(userId)) {
    return
  }

  if (isOffline() && !skipQueue) {
    addToSyncQueue({ type: 'download_metadata', userId, payload: song })
    return
  }

  const client = requireSupabase(supabase)
  const record = buildSongRecord(song)

  const { error: deleteError } = await client
    .from('downloads')
    .delete()
    .eq('user_id', userId)
    .eq('song_id', song.id)

  assertNoSupabaseError(deleteError, 'Unable to update download metadata')

  const { error } = await client.from('downloads').insert({
    user_id: userId,
    song_id: record.song_id,
    song_title: record.song_title,
    artist_name: record.artist_name,
    album_name: record.album_name,
    image_url: record.image_url,
    audio_url: record.audio_url,
    duration: String(record.duration || song.duration || 0),
    downloaded_at: new Date().toISOString(),
  })

  assertNoSupabaseError(error, 'Unable to save download metadata')
  await auditLog('download_activity', { action: 'save', songId: song.id })
  
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hearttune:recommendations-invalidate'))
  }
}

export async function getDownloads(userId: string) {
  if (isLocalOrAnonymousUser(userId)) {
    return []
  }

  const client = requireSupabase(supabase)
  const { data, error } = await client
    .from('downloads')
    .select('id, user_id, song_id, song_title, artist_name, album_name, image_url, audio_url, duration, downloaded_at')
    .eq('user_id', userId)
    .order('downloaded_at', { ascending: false })

  assertNoSupabaseError(error, 'Unable to load downloads metadata')
  return (data || []) as DownloadMetadata[]
}

export async function removeDownloadMetadata(userId: string, songId: string, skipQueue = false) {
  if (isLocalOrAnonymousUser(userId)) {
    return
  }

  if (isOffline() && !skipQueue) {
    addToSyncQueue({ type: 'remove_download_metadata', userId, payload: { id: songId } })
    return
  }

  const client = requireSupabase(supabase)
  const { error } = await client
    .from('downloads')
    .delete()
    .eq('user_id', userId)
    .eq('song_id', songId)

  assertNoSupabaseError(error, 'Unable to remove download metadata')
  await auditLog('download_activity', { action: 'remove', songId })
  
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hearttune:recommendations-invalidate'))
  }
}
