import type { Song, Album, Artist, Playlist } from '../types'

function cleanText(value: unknown): string {
  if (!value) return ''
  return String(value)
    .replace(/&quot;/gi, '"')
    .replace(/&#039;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatImages(url?: string) {
  if (!url) return []
  let clean = String(url).trim()
  if (!clean) return []
  if (clean.startsWith('http://')) {
    clean = `https://${clean.slice('http://'.length)}`
  }
  const hasDimension = /(?:500|300|250|150|50)x(?:500|300|250|150|50)/i.test(clean)
  if (hasDimension) {
    return [
      { quality: '50x50', url: clean.replace(/(?:500|300|250|150|50)x(?:500|300|250|150|50)/i, '50x50') },
      { quality: '150x150', url: clean.replace(/(?:500|300|250|150|50)x(?:500|300|250|150|50)/i, '150x150') },
      { quality: '500x500', url: clean.replace(/(?:500|300|250|150|50)x(?:500|300|250|150|50)/i, '500x500') },
    ]
  }
  return [
    { quality: '50x50', url: clean },
    { quality: '150x150', url: clean },
    { quality: '500x500', url: clean },
  ]
}

const PC1 = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4]
const PC2 = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32]
const SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1]
const IP = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7]
const FP = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25]
const E = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1]
const P = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25]
const S = [
  [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
  [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
  [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
  [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
  [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
  [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
  [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
  [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11]
]

function permute(src: number[], table: number[]): number[] {
  const out: number[] = []
  for (let i = 0; i < table.length; i++) {
    const bit = (src[Math.floor((table[i] - 1) / 8)] >> (7 - ((table[i] - 1) % 8))) & 1
    const byteIdx = Math.floor(i / 8)
    out[byteIdx] = (out[byteIdx] || 0) | (bit << (7 - (i % 8)))
  }
  return out
}

function keySchedule(keyBytes: number[]): number[][] {
  const pc1 = permute(keyBytes, PC1)
  let c = 0
  let d = 0
  for (let i = 0; i < 28; i++) {
    c = (c << 1) | ((pc1[Math.floor(i / 8)] >> (7 - (i % 8))) & 1)
    d = (d << 1) | ((pc1[Math.floor((i + 28) / 8)] >> (7 - ((i + 28) % 8))) & 1)
  }
  const subkeys: number[][] = []
  for (let round = 0; round < 16; round++) {
    const shift = SHIFTS[round]
    c = ((c << shift) | (c >>> (28 - shift))) & 0x0fffffff
    d = ((d << shift) | (d >>> (28 - shift))) & 0x0fffffff
    const cd: number[] = []
    for (let i = 0; i < 28; i++) {
      const bit = (c >>> (27 - i)) & 1
      cd[Math.floor(i / 8)] = (cd[Math.floor(i / 8)] || 0) | (bit << (7 - (i % 8)))
    }
    for (let i = 0; i < 28; i++) {
      const bit = (d >>> (27 - i)) & 1
      const idx = i + 28
      cd[Math.floor(idx / 8)] = (cd[Math.floor(idx / 8)] || 0) | (bit << (7 - (idx % 8)))
    }
    subkeys.push(permute(cd, PC2))
  }
  return subkeys
}

function desBlock(block: number[], subkeys: number[][]): number[] {
  const ip = permute(block, IP)
  let l = (ip[0] << 24) | (ip[1] << 16) | (ip[2] << 8) | ip[3]
  let r = (ip[4] << 24) | (ip[5] << 16) | (ip[6] << 8) | ip[7]
  const keys = [...subkeys].reverse()
  for (let round = 0; round < 16; round++) {
    const rBytes = [(r >>> 24) & 0xff, (r >>> 16) & 0xff, (r >>> 8) & 0xff, r & 0xff]
    const er = permute(rBytes, E)
    const k = keys[round]
    const xor = er.map((b, idx) => b ^ k[idx])
    let sOut = 0
    for (let i = 0; i < 8; i++) {
      const bit6: number[] = []
      for (let j = 0; j < 6; j++) {
        const bitIdx = i * 6 + j
        bit6.push((xor[Math.floor(bitIdx / 8)] >> (7 - (bitIdx % 8))) & 1)
      }
      const row = (bit6[0] << 1) | bit6[5]
      const col = (bit6[1] << 3) | (bit6[2] << 2) | (bit6[3] << 1) | bit6[4]
      const val = S[i][row * 16 + col]
      sOut = (sOut << 4) | val
    }
    const sBytes = [(sOut >>> 24) & 0xff, (sOut >>> 16) & 0xff, (sOut >>> 8) & 0xff, sOut & 0xff]
    const p = permute(sBytes, P)
    const pVal = (p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]
    const nextR = (l ^ pVal) >>> 0
    l = r
    r = nextR
  }
  const preFp = [(r >>> 24) & 0xff, (r >>> 16) & 0xff, (r >>> 8) & 0xff, r & 0xff, (l >>> 24) & 0xff, (l >>> 16) & 0xff, (l >>> 8) & 0xff, l & 0xff]
  return permute(preFp, FP)
}

function base64ToBytes(base64: string): number[] {
  if (typeof Buffer !== 'undefined') {
    return Array.from(Buffer.from(base64, 'base64'))
  }
  const binary = atob(base64)
  const bytes = new Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function bytesToString(bytes: number[]): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('utf8')
  }
  return decodeURIComponent(escape(String.fromCharCode(...bytes)))
}

export function decryptMediaUrl(base64Cipher: string, keyStr = '38346591'): string {
  if (!base64Cipher) return ''
  try {
    const cipherBytes = base64ToBytes(base64Cipher)
    const keyBytes = Array.from(keyStr).map((c) => c.charCodeAt(0))
    const subkeys = keySchedule(keyBytes)
    const plainBytes: number[] = []
    for (let i = 0; i < cipherBytes.length; i += 8) {
      const block = cipherBytes.slice(i, i + 8)
      plainBytes.push(...desBlock(block, subkeys))
    }
    const pad = plainBytes[plainBytes.length - 1]
    const unpadded = pad > 0 && pad <= 8 ? plainBytes.slice(0, plainBytes.length - pad) : plainBytes
    return bytesToString(unpadded)
  } catch {
    return ''
  }
}

type Raw = Record<string, unknown>

const splitList = (value: unknown) =>
  cleanText(typeof value === 'string' ? value : '').split(',').map((part) => part.trim())

/** Every name → ID pair a response carries. Which field has them depends on the endpoint. */
function artistIdsByName(raw: Raw): Map<string, string> {
  const ids = new Map<string, string>()
  const add = (name: unknown, id: unknown) => {
    const key = cleanText(name)
    if (key && id) ids.set(key, String(id))
  }

  for (const map of [raw.artistMap, raw.artistIDMap]) {
    if (map && typeof map === 'object') Object.entries(map).forEach(([name, id]) => add(name, id))
  }

  // Album search: { music: [[name, id]], singers: [[name, id]] }
  if (raw.artist && typeof raw.artist === 'object') {
    for (const pairs of Object.values(raw.artist)) {
      if (Array.isArray(pairs)) pairs.forEach((pair) => Array.isArray(pair) && add(pair[0], pair[1]))
    }
  }

  const lists: [unknown, unknown][] = [
    [raw.music, raw.music_id],
    [raw.primaryArtists, raw.primaryArtistsIds],
    [raw.primary_artists, raw.primary_artists_id],
  ]
  for (const [nameList, idList] of lists) {
    const names = splitList(nameList)
    const listed = splitList(idList)
    // A name can contain a comma. The two lists then no longer line up.
    if (names.length === listed.length) names.forEach((name, i) => add(name, listed[i]))
  }
  return ids
}

/** The ID is empty when the response doesn't give one. */
function creditedArtists(raw: Raw, ...nameFields: string[]) {
  const nameList = nameFields.map((field) => raw[field]).find((value) => typeof value === 'string' && value)
  const ids = artistIdsByName(raw)
  return splitList(nameList)
    .filter(Boolean)
    .map((name) => ({ id: ids.get(name) || '', name }))
}

function formatSong(raw: Record<string, unknown>): Song {
  const primaryArtists = creditedArtists(raw, 'primary_artists', 'singers', 'music')

  const img = String(raw.image || '')
  let downloadUrl: { quality: string; url: string }[] = []

  const encryptedMediaUrl = String(raw.encrypted_media_url || '')
  if (encryptedMediaUrl) {
    const decryptedUrl = decryptMediaUrl(encryptedMediaUrl)
    if (decryptedUrl && decryptedUrl.startsWith('http')) {
      downloadUrl = [
        { quality: '320kbps', url: decryptedUrl.replace(/_96\.(mp4|m4a)$/, '_320.$1') },
        { quality: '160kbps', url: decryptedUrl.replace(/_96\.(mp4|m4a)$/, '_160.$1') },
        { quality: '96kbps', url: decryptedUrl },
      ]
    }
  }

  if (raw.vlink) {
    const vlinkUrl = String(raw.vlink).trim()
    if (vlinkUrl && !downloadUrl.some((u) => u.url === vlinkUrl)) {
      downloadUrl.push({ quality: '128kbps', url: vlinkUrl })
    }
  }

  if (!downloadUrl.length && raw.media_preview_url) {
    downloadUrl = [{ quality: '96kbps', url: String(raw.media_preview_url) }]
  }

  return {
    id: String(raw.id || ''),
    name: cleanText(raw.song || raw.title || ''),
    type: 'song',
    year: raw.year ? String(raw.year) : undefined,
    duration: Number(raw.duration || 0),
    language: cleanText(raw.language || '').toLowerCase(),
    album: {
      id: String(raw.albumid || raw.album_id || ''),
      name: cleanText(raw.album || ''),
      url: String(raw.album_url || ''),
    },
    artists: {
      primary: primaryArtists.length ? primaryArtists : [{ id: '', name: 'Unknown Artist' }],
      all: primaryArtists,
    },
    image: formatImages(img),
    downloadUrl,
  }
}

function formatAlbum(raw: Record<string, unknown>): Album {
  const rawSongs = Array.isArray(raw.songs) ? (raw.songs as Record<string, unknown>[]) : []
  const imgUrl = String(raw.image || raw.imageUrl || raw.img || '')
  const albumTitle = cleanText(raw.name || raw.title || raw.album || '')
  const primaryArtists = creditedArtists(raw, 'primary_artists', 'primaryArtists', 'music', 'artist', 'singers')

  return {
    id: String(raw.id || raw.albumid || raw.album_id || ''),
    name: albumTitle,
    year: raw.year ? String(raw.year) : undefined,
    language: cleanText(raw.language || '').toLowerCase(),
    songCount: rawSongs.length || Number(raw.numsongs || raw.numSongs || 0),
    url: String(raw.perma_url || raw.url || ''),
    artists: {
      primary: primaryArtists.length ? primaryArtists : [{ id: '', name: 'Unknown Artist' }],
    },
    image: formatImages(imgUrl),
    songs: rawSongs.map(formatSong),
  }
}

function formatArtist(raw: Record<string, unknown>): Artist {
  return {
    id: String(raw.id || raw.artistId || ''),
    name: cleanText(raw.name || ''),
    role: cleanText(raw.role || 'singer'),
    image: formatImages(String(raw.image || '')),
  }
}

function formatPlaylist(raw: Record<string, unknown>): Playlist {
  const rawSongs = Array.isArray(raw.songs) ? (raw.songs as Record<string, unknown>[]) : []
  return {
    id: String(raw.id || raw.listid || ''),
    name: cleanText(raw.title || raw.listname || ''),
    description: cleanText(raw.subtitle || ''),
    songCount: rawSongs.length || Number(raw.count || 0),
    image: formatImages(String(raw.image || '')),
    songs: rawSongs.map(formatSong),
    url: String(raw.perma_url || ''),
  }
}

const fallbackMemoryCache = new Map<string, { data: unknown; expiresAt: number }>()
const fallbackInFlight = new Map<string, Promise<{ success: boolean; data?: unknown; error?: string }>>()
const MAX_FALLBACK_CACHE = 600

export async function executeSaavnFallback(reqPath: string): Promise<{ success: boolean; data?: unknown; error?: string }> {
  if (!reqPath) {
    return { success: false, error: 'Missing path parameter' }
  }

  // 1. Fast in-memory cache check
  const now = Date.now()
  const cached = fallbackMemoryCache.get(reqPath)
  if (cached && cached.expiresAt > now) {
    return { success: true, data: cached.data }
  }

  // 2. In-flight request deduplication
  const existingInFlight = fallbackInFlight.get(reqPath)
  if (existingInFlight) {
    return existingInFlight
  }

  const executionPromise = (async () => {
    try {
      const parsedUrl = new URL(`https://dummy${reqPath}`)
      const pathname = parsedUrl.pathname
      const query = parsedUrl.searchParams.get('query') || parsedUrl.searchParams.get('q') || ''
      const page = parsedUrl.searchParams.get('page') || parsedUrl.searchParams.get('p') || '1'
      const limit = parsedUrl.searchParams.get('limit') || parsedUrl.searchParams.get('n') || '20'
      const id = parsedUrl.searchParams.get('ids') || parsedUrl.searchParams.get('id') || pathname.split('/').filter(Boolean).pop() || ''

    let saavnUrl = ''
    // /artists/{id}/songs and /artists/{id}/albums. They must be checked before /songs and /albums.
    const artistList = /\/artists\/([^/]+)\/(songs|albums)\/?$/.exec(pathname)

    if (artistList) {
      const [, artistId, kind] = artistList
      const size = kind === 'songs' ? `n_song=${limit}&n_album=0` : `n_song=0&n_album=${limit}`
      // This call counts pages from 0.
      const upstreamPage = Math.max(0, Number(page) - 1) || 0
      saavnUrl = `https://www.jiosaavn.com/api.php?__call=artist.getArtistPageDetails&artistId=${encodeURIComponent(decodeURIComponent(artistId))}&page=${upstreamPage}&${size}&_format=json`
    } else if (pathname.includes('/search/songs')) {
      saavnUrl = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&p=${page}&n=${limit}&q=${encodeURIComponent(query)}`
    } else if (pathname.includes('/search/albums')) {
      saavnUrl = `https://www.jiosaavn.com/api.php?__call=search.getAlbumResults&_format=json&p=${page}&n=${limit}&q=${encodeURIComponent(query)}`
    } else if (pathname.includes('/search/artists')) {
      saavnUrl = `https://www.jiosaavn.com/api.php?__call=search.getArtistResults&_format=json&p=${page}&n=${limit}&q=${encodeURIComponent(query)}`
    } else if (pathname.includes('/search/playlists')) {
      saavnUrl = `https://www.jiosaavn.com/api.php?__call=search.getPlaylistResults&_format=json&p=${page}&n=${limit}&q=${encodeURIComponent(query)}`
    } else if (pathname.includes('/songs')) {
      saavnUrl = `https://www.jiosaavn.com/api.php?__call=song.getDetails&pids=${encodeURIComponent(id)}&_format=json`
    } else if (pathname.includes('/albums')) {
      saavnUrl = `https://www.jiosaavn.com/api.php?__call=content.getAlbumDetails&albumid=${encodeURIComponent(id)}&_format=json`
    } else if (pathname.includes('/playlists')) {
      saavnUrl = `https://www.jiosaavn.com/api.php?__call=playlist.getDetails&listid=${encodeURIComponent(id)}&_format=json`
    } else if (pathname.includes('/artists')) {
      saavnUrl = `https://www.jiosaavn.com/api.php?__call=artist.getArtistPageDetails&artistId=${encodeURIComponent(id)}&_format=json`
    } else {
      return { success: false, error: `Unsupported fallback path: ${pathname}` }
    }

    const saavnRes = await fetch(saavnUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
    })

    if (!saavnRes.ok) {
      throw new Error(`JioSaavn upstream error: ${saavnRes.status}`)
    }

    const text = await saavnRes.text()
    const cleaned = text.trim().replace(/^[^{[]+/, '').replace(/[^}\]]+$/, '')
    const json = JSON.parse(cleaned)

    let data: unknown

    if (artistList?.[2] === 'songs') {
      const list = Array.isArray(json.topSongs?.songs) ? json.topSongs.songs : []
      data = { songs: list.map(formatSong), total: Number(json.topSongs?.total || list.length) }
    } else if (artistList) {
      const list = Array.isArray(json.topAlbums?.albums) ? json.topAlbums.albums : []
      data = { albums: list.map(formatAlbum), total: Number(json.topAlbums?.total || list.length) }
    } else if (pathname.includes('/search/songs')) {
      const results = Array.isArray(json.results) ? json.results.map(formatSong) : []
      data = { results, total: Number(json.total || results.length) }
    } else if (pathname.includes('/search/albums')) {
      const results = Array.isArray(json.results) ? json.results.map(formatAlbum) : []
      data = { results, total: Number(json.total || results.length) }
    } else if (pathname.includes('/search/artists')) {
      const results = Array.isArray(json.results) ? json.results.map(formatArtist) : []
      data = { results, total: Number(json.total || results.length) }
    } else if (pathname.includes('/search/playlists')) {
      const results = Array.isArray(json.results) ? json.results.map(formatPlaylist) : []
      data = { results, total: Number(json.total || results.length) }
    } else if (pathname.includes('/songs')) {
      const jsonRec = json as Record<string, unknown>
      const rawSongs = Array.isArray(jsonRec.songs)
        ? (jsonRec.songs as Record<string, unknown>[])
        : Object.values(jsonRec).filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && ('id' in item || 'song' in item)))
      data = rawSongs.map(formatSong)
    } else if (pathname.includes('/albums')) {
      data = formatAlbum(json)
    } else if (pathname.includes('/playlists')) {
      data = formatPlaylist(json)
    } else if (pathname.includes('/artists')) {
      const artistData = formatArtist(json)
      const topSongsRaw = Array.isArray(json.topSongs?.songs) ? json.topSongs.songs : Array.isArray(json.topSongs) ? json.topSongs : []
      const topAlbumsRaw = Array.isArray(json.topAlbums?.albums) ? json.topAlbums.albums : Array.isArray(json.topAlbums) ? json.topAlbums : []
      data = {
        ...artistData,
        topSongs: topSongsRaw.map(formatSong),
        topAlbums: topAlbumsRaw.map(formatAlbum),
      }
    }

    // 3. Cache valid successful responses
    const ttl = pathname.includes('/search') ? 10 * 60 * 1000 : 30 * 60 * 1000
    if (fallbackMemoryCache.size > MAX_FALLBACK_CACHE) {
      // Prune oldest entries if cache exceeds boundary
      const keysToDelete = Array.from(fallbackMemoryCache.keys()).slice(0, 100)
      for (const k of keysToDelete) fallbackMemoryCache.delete(k)
    }
    fallbackMemoryCache.set(reqPath, { data, expiresAt: Date.now() + ttl })

    return { success: true, data }
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Fallback request failed'
    return { success: false, error: msg }
  } finally {
    fallbackInFlight.delete(reqPath)
  }
})()

  fallbackInFlight.set(reqPath, executionPromise)
  return executionPromise
}
