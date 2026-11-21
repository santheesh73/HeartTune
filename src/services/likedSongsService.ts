import type { Song } from '../types'
import { supabase } from '../lib/supabase'
import { buildSongRecord, mapRecordToSong } from './songRecord'
import { assertNoSupabaseError, requireSupabase, isOffline, isLocalOrAnonymousUser } from './serviceUtils'
import { getSongs } from '../api/saavn'
import { addToSyncQueue } from './syncService'

async function hydrateLikedSongs(songs: Song[]) {
  if (!songs.length) return songs

  try {
    const freshSongs = await getSongs(songs.map((song) => song.id))
    const freshById = new Map(freshSongs.map((song) => [song.id, song]))

    return songs.map((song) => {
      const freshSong = freshById.get(song.id)
      if (!freshSong) return song

      return {
        ...song,
        ...freshSong,
        album: freshSong.album?.name ? freshSong.album : song.album,
        artists: freshSong.artists?.primary?.length ? freshSong.artists : song.artists,
        image: freshSong.image?.length ? freshSong.image : song.image,
        downloadUrl: freshSong.downloadUrl?.length ? freshSong.downloadUrl : song.downloadUrl,
        duration: freshSong.duration || song.duration,
      }
    })
  } catch {
    // Saved metadata still keeps the library usable while the catalog is offline.
    return songs
  }
}

export async function likeSong(userId: string, song: Song, skipQueue = false) {
  if (isLocalOrAnonymousUser(userId)) {
    return null
  }

  if (isOffline() && !skipQueue) {
    addToSyncQueue({ type: 'like', userId, payload: song })
    return null
  }

  const client = requireSupabase(supabase)
  const record = buildSongRecord(song)

  try {
    await client
      .from('liked_songs')
      .delete()
      .eq('user_id', userId)
      .eq('song_id', song.id)
  } catch {
    // best-effort cleanup
  }

  const { data, error } = await client
    .from('liked_songs')
    .insert({
      user_id: userId,
      ...record,
      source: 'jiosaavn',
    })
    .select('*')
    .single()

  assertNoSupabaseError(error, 'Unable to like song')
  
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hearttune:recommendations-invalidate'))
    void fetch('/api/interaction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId,
        trackId: song.id,
        eventType: 'save',
        song,
      }),
    }).catch(() => {})
  }
  
  return data
}

export async function unlikeSong(userId: string, songId: string, skipQueue = false) {
  if (isLocalOrAnonymousUser(userId)) {
    return
  }

  if (isOffline() && !skipQueue) {
    addToSyncQueue({ type: 'unlike', userId, payload: { id: songId } })
    return
  }

  const client = requireSupabase(supabase)
  const { error } = await client
    .from('liked_songs')
    .delete()
    .eq('user_id', userId)
    .eq('song_id', songId)

  assertNoSupabaseError(error, 'Unable to unlike song')
  
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hearttune:recommendations-invalidate'))
  }
}

export async function getLikedSongs(userId: string) {
  if (isLocalOrAnonymousUser(userId)) {
    return []
  }

  const client = requireSupabase(supabase)
  const { data, error } = await client
    .from('liked_songs')
    .select('song_id, song_title, artist_name, album_name, image_url, audio_url, duration')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })

  assertNoSupabaseError(error, 'Unable to load liked songs')

  // Strictly deduplicate by song_id (keeping the newest row by created_at)
  const seenSongIds = new Set<string>()
  const uniqueRecords: typeof data = []
  for (const item of data || []) {
    if (!item.song_id) continue
    const key = String(item.song_id).trim()
    if (!seenSongIds.has(key)) {
      seenSongIds.add(key)
      uniqueRecords.push(item)
    }
  }

  return hydrateLikedSongs(uniqueRecords.map((item) => mapRecordToSong(item)))
}

export async function isSongLiked(userId: string, songId: string) {
  if (isLocalOrAnonymousUser(userId)) {
    return false
  }

  const client = requireSupabase(supabase)
  const { count, error } = await client
    .from('liked_songs')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('song_id', songId)

  assertNoSupabaseError(error, 'Unable to check liked song')
  return (count || 0) > 0
}
