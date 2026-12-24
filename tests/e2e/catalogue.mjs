// A small fake JioSaavn catalogue. Field names and ID formats match what www.jiosaavn.com/api.php
// really returns (sampled December 2026), including which fields are missing from which response.
import { createCipheriv } from 'node:crypto'

export const SONG_SECONDS = 30

const ARTISTS = [
  ['455663', 'Anirudh Ravichander'],
  ['459320', 'Arijit Singh'],
  ['455130', 'Shreya Ghoshal'],
  ['456269', 'A.R. Rahman'],
  ['672010', 'Sid Sriram'],
  ['455240', 'Yuvan Shankar Raja'],
]

const ALBUMS = ['Monsoon Letters', 'Neon Harbour', 'Paper Lanterns', 'Copper Sky', 'Velvet Station', 'Silver Tides', 'Amber Street', 'Winter Radio']
const FIRST = ['Quiet', 'Golden', 'Broken', 'Endless', 'Hidden', 'Falling', 'Burning', 'Distant', 'Electric', 'Gentle']
const SECOND = ['Rivers', 'Windows', 'Mirrors', 'Gardens', 'Engines', 'Shadows', 'Voices', 'Islands']

// JioSaavn encrypts stream URLs with single DES. Triple DES with one key repeated is the same cipher.
function encryptMediaUrl(url) {
  const cipher = createCipheriv('des-ede3-ecb', Buffer.from('38346591'.repeat(3)), null)
  return Buffer.concat([cipher.update(url, 'utf8'), cipher.final()]).toString('base64')
}

export const artists = ARTISTS.map(([id, name]) => ({ id, name }))

export const albums = ALBUMS.map((name, a) => {
  const id = String(5001 + a)
  const lead = artists[a % artists.length]
  const guest = artists[(a + 1) % artists.length]
  const language = a % 2 ? 'hindi' : 'tamil'
  const songs = FIRST.map((first, n) => {
    const credited = n % 2 ? [lead, guest] : [lead]
    const songId = `s${id}n${n}`
    return {
      id: songId,
      type: '',
      song: `${first} ${SECOND[a]}`,
      album: name,
      year: '2024',
      music: lead.name,
      music_id: lead.id,
      primary_artists: credited.map((x) => x.name).join(', '),
      primary_artists_id: credited.map((x) => x.id).join(', '),
      singers: credited.map((x) => x.name).join(', '),
      artistMap: Object.fromEntries(credited.map((x) => [x.name, x.id])),
      image: `https://c.saavncdn.com/${id}/cover-150x150.jpg`,
      albumid: id,
      language,
      duration: String(SONG_SECONDS),
      encrypted_media_url: encryptMediaUrl(`https://aac.saavncdn.com/${id}/${songId}_96.mp4`),
      perma_url: `https://www.jiosaavn.com/song/x/${songId}`,
      album_url: `https://www.jiosaavn.com/album/x/${id}`,
      play_count: String(100000 - a * 1000 - n * 10),
    }
  })
  return { id, name, lead, guest, language, songs, image: `https://c.saavncdn.com/${id}/cover-150x150.jpg` }
})

export const songs = albums.flatMap((album) => album.songs)

function matches(text, query) {
  const haystack = text.toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => haystack.includes(word))
}

// Mood and chart searches ("top tamil songs") match nothing here by name, so they get the whole list.
function find(list, textOf, query) {
  if (/^zzz/.test(query)) return []
  const hits = list.filter((item) => matches(textOf(item), query))
  return hits.length ? hits : list
}

function page(list, params) {
  const size = Number(params.get('n') || 20)
  const start = (Number(params.get('p') || 1) - 1) * size
  return { total: list.length, start: start + 1, results: list.slice(start, start + size) }
}

/** Answers one api.php request the way JioSaavn does. */
export function answer(params) {
  const query = params.get('q') || ''
  switch (params.get('__call')) {
    case 'search.getResults':
      return page(find(songs, (s) => `${s.song} ${s.album} ${s.primary_artists}`, query), params)
    case 'search.getAlbumResults':
      return page(
        find(albums, (a) => `${a.name} ${a.lead.name}`, query).map((a) => ({
          albumid: a.id,
          title: a.name,
          year: '2024',
          image: a.image,
          music: a.lead.name,
          primary_artists: a.lead.name,
          artist: { music: [[a.lead.name, a.lead.id]], singers: [[a.lead.name, a.lead.id], [a.guest.name, a.guest.id]] },
          language: a.language,
        })),
        params
      )
    case 'search.getArtistResults': {
      const hits = artists.filter((x) => matches(x.name, query))
      return page(hits.map((x) => ({ ...x, role: 'Artist', image: `https://c.saavncdn.com/artists/${x.id}_50x50.jpg` })), params)
    }
    case 'search.getPlaylistResults':
      return page([], params)
    case 'song.getDetails':
      return Object.fromEntries(
        (params.get('pids') || '').split(',').flatMap((id) => {
          const song = songs.find((s) => s.id === id)
          return song ? [[id, song]] : []
        })
      )
    case 'content.getAlbumDetails': {
      const album = albums.find((a) => a.id === params.get('albumid'))
      if (!album) return { error: { code: 'INPUT_INVALID' } }
      return {
        albumid: album.id,
        title: album.name,
        name: album.name,
        year: '2024',
        primary_artists: album.lead.name,
        primary_artists_id: album.lead.id,
        image: album.image,
        songs: album.songs,
      }
    }
    case 'artist.getArtistPageDetails': {
      // An unknown ID gets a nameless artist, not an error.
      const id = params.get('artistId') || ''
      const artist = artists.find((x) => x.id === id)
      const own = artist ? albums.filter((a) => a.lead.id === id) : []
      const topSongs = own.flatMap((a) => a.songs)
      return {
        artistId: id,
        name: artist?.name || '',
        image: artist ? `https://c.saavncdn.com/artists/${id}_150x150.jpg` : 'https://static.saavncdn.com/_i/share-image-2.png',
        type: 'artist',
        topSongs: { songs: topSongs.slice(0, Number(params.get('n_song') || 10)), total: String(topSongs.length) },
        topAlbums: {
          albums: own.map((a) => ({
            albumid: a.id,
            album: a.name,
            year: '2024',
            imageUrl: a.image,
            language: a.language,
            numSongs: String(a.songs.length),
            primaryArtists: a.lead.name,
            primaryArtistsIds: a.lead.id,
          })),
          total: String(own.length),
        },
      }
    }
    default:
      return {}
  }
}
