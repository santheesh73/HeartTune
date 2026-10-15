import type { Song, UserPlaylist } from '../types'
import type { PlaylistUpdate } from '../types/database'
import { supabase } from '../lib/supabase'
import { auditLog } from '../lib/monitoring'
import { buildSongRecord, mapRecordToSong } from './songRecord'
import { assertNoSupabaseError, requireSupabase } from './serviceUtils'
import { deduplicateSongList, areSongsDuplicate } from '../lib/utils/queueDeduplication'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'

interface PlaylistInput {
  name: string
  description?: string
  cover_image?: string
  is_public?: boolean
}

export async function createPlaylist(userId: string, input: PlaylistInput) {
  const client = requireSupabase(supabase)
  const safeName = input.name?.trim() || 'Imported Playlist'
  const { data, error } = await client
    .from('user_playlists')
    .insert({
      user_id: userId,
      name: safeName,
      description: input.description || null,
      cover_image: input.cover_image || null,
      is_public: input.is_public ?? false,
    })
    .select('*')
    .single()

  assertNoSupabaseError(error, 'Unable to create playlist')
  await auditLog('playlist_modification', { action: 'create', playlistId: data?.id })
  const newPl: UserPlaylist = { ...(data as UserPlaylist), songCount: 0, songs: [] }
  try {
    const cacheKey = `hearttune_user_playlists:${userId}`
    const existing = readOfflineCache<UserPlaylist[]>(cacheKey, [])
    writeOfflineCache(cacheKey, [newPl, ...existing.filter((p) => p.id !== newPl.id)])
  } catch {
    // Non-fatal cache write
  }
  return newPl
}

function extractCleanImageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed[parsed.length - 1]?.url || parsed[0]?.url || null
      }
    } catch {
      // Ignore
    }
  }
  return trimmed.startsWith('http') ? trimmed : null
}

export async function getUserPlaylists(userId: string) {
  const client = requireSupabase(supabase)
  const { data, error } = await client
    .from('user_playlists')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })

  assertNoSupabaseError(error, 'Unable to load playlists')

  const playlists = (data || []) as UserPlaylist[]

  if (!playlists.length) return []

  const playlistIds = playlists.map((playlist) => playlist.id)
  const { data: playlistSongs, error: songsError } = await client
    .from('playlist_songs')
    .select('playlist_id, image_url, position')
    .in('playlist_id', playlistIds)
    .order('position', { ascending: true })

  assertNoSupabaseError(songsError, 'Unable to load playlist songs')

  const counts = new Map<string, number>()
  const imagesByPlaylist = new Map<string, string[]>()
  ;(playlistSongs || []).forEach((item) => {
    counts.set(item.playlist_id, (counts.get(item.playlist_id) || 0) + 1)
    const validUrl = extractCleanImageUrl(item.image_url)
    if (validUrl) {
      const existing = imagesByPlaylist.get(item.playlist_id) || []
      if (existing.length < 4 && !existing.includes(validUrl)) {
        existing.push(validUrl)
        imagesByPlaylist.set(item.playlist_id, existing)
      }
    }
  })

  return playlists.map((playlist) => {
    const songImages = imagesByPlaylist.get(playlist.id) || []
    const derivedCover = playlist.cover_image || songImages[0] || null
    return {
      ...playlist,
      cover_image: derivedCover,
      cover_images: songImages,
      songCount: counts.get(playlist.id) || 0,
    }
  })
}

export const getPlaylists = getUserPlaylists

export async function updatePlaylist(playlistId: string, updates: PlaylistInput) {
  const client = requireSupabase(supabase)
  const payload: PlaylistUpdate = {
    name: updates.name,
    description: updates.description || null,
    cover_image: updates.cover_image || null,
    is_public: updates.is_public,
  }

  const { data, error } = await client
    .from('user_playlists')
    .update(payload)
    .eq('id', playlistId)
    .select('*')
    .single()

  assertNoSupabaseError(error, 'Unable to update playlist')
  await auditLog('playlist_modification', { action: 'update', playlistId })
  return data as UserPlaylist
}

export async function getPlaylistById(userId: string, playlistId: string) {
  const client = requireSupabase(supabase)
  let query = client.from('user_playlists').select('*').eq('id', playlistId)
  if (userId) {
    query = query.or(`user_id.eq.${userId},is_public.eq.true`)
  } else {
    query = query.eq('is_public', true)
  }

  const { data, error } = await query.maybeSingle()

  assertNoSupabaseError(error, 'Unable to load playlist')
  if (!data) return null

  const { data: songs, error: songsError } = await client
    .from('playlist_songs')
    .select(
      'song_id, song_title, artist_name, album_name, image_url, audio_url, duration, position'
    )
    .eq('playlist_id', playlistId)
    .order('position', { ascending: true })

  assertNoSupabaseError(songsError, 'Unable to load playlist songs')

  const mappedSongs = (songs || []).map((item) => mapRecordToSong(item))
  const uniqueSongs = deduplicateSongList(mappedSongs, { allowUserAddedDuplicates: true }).queue

  const distinctSongImages: string[] = []
  uniqueSongs.forEach((song) => {
    const imgUrl = Array.isArray(song.image) && song.image.length > 0
      ? song.image[song.image.length - 1]?.url
      : typeof song.image === 'string' ? song.image : null
    const valid = extractCleanImageUrl(imgUrl)
    if (valid && distinctSongImages.length < 4 && !distinctSongImages.includes(valid)) {
      distinctSongImages.push(valid)
    }
  })

  const derivedCover = data.cover_image || distinctSongImages[0] || null

  return {
    ...(data as UserPlaylist),
    cover_image: derivedCover,
    cover_images: distinctSongImages,
    songCount: uniqueSongs.length,
    songs: uniqueSongs,
  }
}

export async function addSongToPlaylist(playlistId: string, userId: string, song: Song) {
  const client = requireSupabase(supabase)
  const { count, error: countError } = await client
    .from('playlist_songs')
    .select('id', { count: 'exact', head: true })
    .eq('playlist_id', playlistId)
    .eq('song_id', song.id)

  assertNoSupabaseError(countError, 'Unable to inspect playlist songs')

  if ((count || 0) > 0) return false

  const { count: totalSongs, error: totalError } = await client
    .from('playlist_songs')
    .select('id', { count: 'exact', head: true })
    .eq('playlist_id', playlistId)

  assertNoSupabaseError(totalError, 'Unable to calculate playlist position')

  const record = buildSongRecord(song)
  const { error } = await client.from('playlist_songs').insert({
    playlist_id: playlistId,
    user_id: userId,
    ...record,
    position: totalSongs || 0,
  })

  assertNoSupabaseError(error, 'Unable to add song to playlist')

  if (record.image_url) {
    const { data: currentPl } = await client
      .from('user_playlists')
      .select('cover_image')
      .eq('id', playlistId)
      .maybeSingle()
    if (currentPl && !currentPl.cover_image) {
      await client
        .from('user_playlists')
        .update({ cover_image: record.image_url })
        .eq('id', playlistId)
    }
  }

  await auditLog('playlist_modification', { action: 'add_song', playlistId, songId: song.id })
  return true
}

export async function addSongsToPlaylist(playlistId: string, userId: string, songs: Song[]) {
  if (!songs.length) return false
  
  const client = requireSupabase(supabase)
  
  // Deduplicate incoming songs batch first to prevent duplicates within batch
  const uniqueBatch = deduplicateSongList(songs, { allowUserAddedDuplicates: false }).queue
  if (uniqueBatch.length === 0) return false

  // 1. Get existing songs to avoid duplicates
  const { data: existingSongs, error: existingError } = await client
    .from('playlist_songs')
    .select('song_id, song_title, artist_name')
    .eq('playlist_id', playlistId)
    
  assertNoSupabaseError(existingError, 'Unable to inspect playlist songs')
  const existingSongIds = new Set((existingSongs || []).map((s) => String(s.song_id || '').trim()).filter(Boolean))
  
  // Filter out songs already in the playlist
  const existingMapped = (existingSongs || []).map((s) => ({
    id: s.song_id,
    name: s.song_title,
    artists: { primary: [{ id: '', name: s.artist_name || '' }] },
  })) as Song[]

  const newSongs = uniqueBatch.filter((s) => {
    const cleanId = String(s.id || '').trim()
    if (cleanId && existingSongIds.has(cleanId)) return false
    if (existingMapped.some((existing) => areSongsDuplicate(existing, s))) return false
    return true
  })
  if (newSongs.length === 0) return true

  // 2. Get current max position
  const { count: totalSongs, error: totalError } = await client
    .from('playlist_songs')
    .select('id', { count: 'exact', head: true })
    .eq('playlist_id', playlistId)

  assertNoSupabaseError(totalError, 'Unable to calculate playlist position')
  const startPosition = totalSongs || 0

  // 3. Build records array with strict song_id deduplication and NOT NULL fallbacks
  const seenSongIds = new Set<string>()
  const recordsToInsert = []
  for (const song of newSongs) {
    const cleanId = String(song.id || '').trim()
    if (!cleanId || seenSongIds.has(cleanId) || existingSongIds.has(cleanId)) continue
    seenSongIds.add(cleanId)
    const record = buildSongRecord(song)
    recordsToInsert.push({
      playlist_id: playlistId,
      user_id: userId,
      ...record,
      song_id: cleanId,
      song_title: record.song_title?.trim() || song.name?.trim() || 'Untitled Song',
      artist_name: record.artist_name?.trim() || 'Unknown Artist',
      position: startPosition + recordsToInsert.length,
    })
  }

  if (recordsToInsert.length === 0) return true

  // 4. Batch insert in resilient chunks (40 items per chunk) to avoid PostgREST timeouts or payload limits
  const CHUNK_SIZE = 40
  for (let i = 0; i < recordsToInsert.length; i += CHUNK_SIZE) {
    const chunk = recordsToInsert.slice(i, i + CHUNK_SIZE)
    const { error: upsertError } = await client
      .from('playlist_songs')
      .upsert(chunk, { onConflict: 'playlist_id,song_id', ignoreDuplicates: true })

    if (upsertError) {
      const { error: insertError } = await client.from('playlist_songs').insert(chunk)
      if (insertError) {
        console.warn('Batch chunk insert error, falling back to item-by-item:', insertError.message)
        for (const item of chunk) {
          const { error: itemError } = await client
            .from('playlist_songs')
            .upsert(item, { onConflict: 'playlist_id,song_id', ignoreDuplicates: true })
          if (itemError) {
            try {
              await client.from('playlist_songs').insert(item)
            } catch {
              // Ignore single item duplicate or constraint conflict
            }
          }
        }
      }
    }
  }

  const firstArtwork = recordsToInsert.find((r) => r.image_url)?.image_url
  if (firstArtwork) {
    const { data: currentPl } = await client
      .from('user_playlists')
      .select('cover_image')
      .eq('id', playlistId)
      .maybeSingle()
    if (currentPl && !currentPl.cover_image) {
      await client
        .from('user_playlists')
        .update({ cover_image: firstArtwork })
        .eq('id', playlistId)
    }
  }

  // Update local offline cache for immediate responsiveness
  try {
    const detailCacheKey = `hearttune_playlist_detail:${userId}:${playlistId}`
    const existingDetail = readOfflineCache<UserPlaylist | null>(detailCacheKey, null)
    if (existingDetail) {
      const updatedSongs = [...(existingDetail.songs || []), ...newSongs]
      writeOfflineCache(detailCacheKey, {
        ...existingDetail,
        songs: updatedSongs,
        songCount: updatedSongs.length,
        cover_image: existingDetail.cover_image || firstArtwork || null,
      })
    }
  } catch {
    // Non-fatal cache update
  }

  await auditLog('playlist_modification', { action: 'add_songs_batch', playlistId, count: recordsToInsert.length })
  return true
}

export async function removeSongFromPlaylist(playlistId: string, songId: string) {
  const client = requireSupabase(supabase)
  const { error } = await client
    .from('playlist_songs')
    .delete()
    .eq('playlist_id', playlistId)
    .eq('song_id', songId)

  assertNoSupabaseError(error, 'Unable to remove song from playlist')
  await auditLog('playlist_modification', { action: 'remove_song', playlistId, songId })
}

export async function deletePlaylist(playlistId: string) {
  const client = requireSupabase(supabase)
  const { error: songsError } = await client
    .from('playlist_songs')
    .delete()
    .eq('playlist_id', playlistId)

  assertNoSupabaseError(songsError, 'Unable to clear playlist songs')

  const { error } = await client
    .from('user_playlists')
    .delete()
    .eq('id', playlistId)

  assertNoSupabaseError(error, 'Unable to delete playlist')
  await auditLog('playlist_modification', { action: 'delete', playlistId })
}
