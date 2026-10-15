import { getBestAudioUrl, getArtistNames } from '../api/saavn'
import type { Song } from '../types'
import { getSourceArtworkUrl, resizeArtworkUrl } from '../lib/utils/artwork'

interface SongRecordShape {
  song_id: string
  song_title: string
  artist_name: string
  album_name: string | null
  image_url: string | null
  audio_url: string | null
  duration?: string | null
}

function parseArtists(artistName: string) {
  return artistName
    .split(',')
    .map((name, index) => ({
      id: `${index}`,
      name: name.trim(),
    }))
    .filter((artist) => artist.name.length > 0)
}

export function buildSongRecord(song: Song): SongRecordShape {
  const artworkUrl = getSourceArtworkUrl(song.image, '500x500')
  const artist = getArtistNames(song)?.trim() || 'Unknown Artist'
  const title = song.name?.trim() || 'Untitled Song'

  return {
    song_id: String(song.id || '').trim(),
    song_title: title,
    artist_name: artist,
    album_name: song.album?.name || '',
    // The app icon is a rendering fallback, not song metadata. Saving it here
    // makes a temporary missing image permanent across every future session.
    image_url: artworkUrl || null,
    audio_url: getBestAudioUrl(song),
    duration: String(song.duration || 0),
  }
}

export function mapRecordToSong(record: SongRecordShape): Song {
  const imageUrl = record.image_url || ''
  let parsedLegacyImages = null

  if (imageUrl.startsWith('[') && imageUrl.endsWith(']')) {
    try {
      parsedLegacyImages = JSON.parse(imageUrl)
    } catch {
      // Ignore
    }
  }

  const images = Array.isArray(parsedLegacyImages)
    ? parsedLegacyImages.map((img: { quality?: string; url?: string }) => ({
        quality: img.quality || '500x500',
        url: resizeArtworkUrl(img.url || '', img.quality || '500x500'),
      }))
    : imageUrl
    ? [
        { quality: '50x50', url: resizeArtworkUrl(imageUrl, '50x50') },
        { quality: '150x150', url: resizeArtworkUrl(imageUrl, '150x150') },
        { quality: '500x500', url: resizeArtworkUrl(imageUrl, '500x500') },
      ]
    : []

  return {
    id: record.song_id,
    name: record.song_title,
    type: 'song',
    duration: Number(record.duration) || 0,
    album: {
      id: record.album_name || record.song_id,
      name: record.album_name || 'Unknown Album',
    },
    artists: {
      primary: parseArtists(record.artist_name),
    },
    image: images,
    downloadUrl: record.audio_url
      ? [{ quality: '320kbps', url: record.audio_url }]
      : [],
  }
}
