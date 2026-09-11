import type { Playlist, UserPlaylist, Song } from '../../types'
import { supabase } from '../supabase'
import { searchPlaylists } from '../../api/saavn'

export interface PlaylistSearchOptions {
  query: string
  userId?: string | null
  matchingSongs?: Song[]
  limit?: number
}

export interface ScoredPlaylist {
  playlist: Playlist | UserPlaylist
  score: number
  matchedTrackCount: number
}

/**
 * Discovers playlists via:
 * 1. Playlist metadata (name, description) in user/public playlists.
 * 2. Playlists containing tracks matching the query or candidate songs.
 * 3. Editorial/catalog playlists from the music catalog.
 *
 * Enforces privacy: private playlists from other users are strictly excluded.
 */
export async function searchPlaylistsWithTracks(
  options: PlaylistSearchOptions
): Promise<(Playlist | UserPlaylist)[]> {
  const { query, userId, matchingSongs = [], limit = 12 } = options
  const trimmed = query.trim()
  if (!trimmed) return []

  const lowerQuery = trimmed.toLowerCase()
  const matchingSongIds = Array.from(new Set(matchingSongs.map((s) => s.id).filter(Boolean))).slice(0, 20)
  const scoredMap = new Map<string, ScoredPlaylist>()

  // 1. Fetch catalog editorial playlists via Saavn API
  const catalogPromise = searchPlaylists(trimmed, 1, limit)
    .then((res) => res.results || [])
    .catch(() => [] as Playlist[])

  // 2. Fetch User & Public Playlists from Supabase
  const dbPromise = (async () => {
    if (!supabase) return

    try {
      // Build visibility filter: public playlists or owned by current user
      let playlistQuery = supabase
        .from('user_playlists')
        .select('*')

      if (userId) {
        playlistQuery = playlistQuery.or(`is_public.eq.true,user_id.eq.${userId}`)
      } else {
        playlistQuery = playlistQuery.eq('is_public', true)
      }

      // Match name or description
      const { data: matchedMeta } = await playlistQuery
        .or(`name.ilike.%${trimmed}%,description.ilike.%${trimmed}%`)
        .limit(limit)

      if (matchedMeta && matchedMeta.length > 0) {
        for (const pl of matchedMeta as UserPlaylist[]) {
          const plName = (pl.name || '').toLowerCase()
          let score = 2.0
          if (plName === lowerQuery) score += 4.0
          else if (plName.includes(lowerQuery)) score += 2.0
          if (pl.user_id === userId) score += 1.0

          scoredMap.set(pl.id, {
            playlist: pl,
            score,
            matchedTrackCount: 0,
          })
        }
      }

      // Track-in-playlist discovery: Find playlists containing matching songs
      if (matchingSongIds.length > 0 || trimmed.length >= 3) {
        let songFilter = `song_title.ilike.%${trimmed}%`
        if (matchingSongIds.length > 0) {
          songFilter += `,song_id.in.(${matchingSongIds.join(',')})`
        }

        const { data: trackMatches } = await supabase
          .from('playlist_songs')
          .select('playlist_id, song_title, song_id')
          .or(songFilter)
          .limit(60)

        if (trackMatches && trackMatches.length > 0) {
          // Tally matching tracks per playlist
          const playlistTrackTally = new Map<string, number>()
          for (const item of trackMatches) {
            playlistTrackTally.set(
              item.playlist_id,
              (playlistTrackTally.get(item.playlist_id) || 0) + 1
            )
          }

          const plIdsToFetch = Array.from(playlistTrackTally.keys()).filter(
            (id) => !scoredMap.has(id)
          )

          if (plIdsToFetch.length > 0) {
            let plFetchQuery = supabase
              .from('user_playlists')
              .select('*')
              .in('id', plIdsToFetch)

            if (userId) {
              plFetchQuery = plFetchQuery.or(`is_public.eq.true,user_id.eq.${userId}`)
            } else {
              plFetchQuery = plFetchQuery.eq('is_public', true)
            }

            const { data: trackParentPlaylists } = await plFetchQuery

            if (trackParentPlaylists) {
              for (const pl of trackParentPlaylists as UserPlaylist[]) {
                const matchCount = playlistTrackTally.get(pl.id) || 1
                const score = 2.0 + Math.min(matchCount * 1.2, 4.0) + (pl.user_id === userId ? 1.0 : 0)

                scoredMap.set(pl.id, {
                  playlist: pl,
                  score,
                  matchedTrackCount: matchCount,
                })
              }
            }
          } else {
            // Update matchedTrackCount on existing entries
            playlistTrackTally.forEach((count, id) => {
              const existing = scoredMap.get(id)
              if (existing) {
                existing.matchedTrackCount = count
                existing.score += Math.min(count * 1.2, 4.0)
              }
            })
          }
        }
      }
    } catch (err) {
      console.warn('Database playlist search error:', err)
    }
  })()

  const [catalogPlaylists] = await Promise.all([catalogPromise, dbPromise])

  // 3. Score and merge catalog playlists
  for (const pl of catalogPlaylists) {
    if (scoredMap.has(pl.id)) continue
    const plName = (pl.name || '').toLowerCase()
    let score = 1.5
    if (plName === lowerQuery) score += 3.5
    else if (plName.includes(lowerQuery)) score += 1.8

    scoredMap.set(pl.id, {
      playlist: pl,
      score,
      matchedTrackCount: 0,
    })
  }

  // 4. Sort by score descending and return
  return Array.from(scoredMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.playlist)
}
