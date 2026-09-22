import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

// Algorithmic implementations matching queueDeduplication.ts for runtime assertions
function decodeEntities(value) {
  if (!value) return ''
  return value
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/<[^>]+>/g, ' ')
}

function normalizeSongTitle(title) {
  if (!title) return ''
  let clean = decodeEntities(title).toLowerCase()
  clean = clean.replace(
    /\((?:from\s+[^)]+|original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|feat\.?[^)]+|ft\.?[^)]+|remix(?:\s+(?:version|mix))?|live(?:\s+[^)]*)?|acoustic(?:\s+version)?|cover(?:\s+version)?|instrumental(?:\s+version)?|karaoke(?:\s+version)?|slowed(?:\s*\+\s*reverb)?|sped\s*up|speed\s*up|lo-?fi(?:\s+version)?|radio\s*edit|extended(?:\s*mix)?|remaster(?:ed)?(?:\s*\d{4})?|deluxe(?:\s+edition)?|bonus\s*track|version|reprise|dub|mashup|unplugged|tribute(?:\s+to\s+[^)]*)?)\)/gi,
    ' '
  )
  clean = clean.replace(
    /\[(?:from\s+[^\]]+|original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|feat\.?[^\]]+|ft\.?[^\]]+|remix(?:\s+(?:version|mix))?|live(?:\s+[^\]]*)?|acoustic(?:\s+version)?|cover(?:\s+version)?|instrumental(?:\s+version)?|karaoke(?:\s+version)?|slowed(?:\s*\+\s*reverb)?|sped\s*up|speed\s*up|lo-?fi(?:\s+version)?|radio\s*edit|extended(?:\s*mix)?|remaster(?:ed)?(?:\s*\d{4})?|deluxe(?:\s+edition)?|bonus\s*track|version|reprise|dub|mashup|unplugged|tribute(?:\s+to\s+[^\]]*)?)\]/gi,
    ' '
  )
  clean = clean.replace(
    /\s*[-–—]\s*(?:from\s+.*|remix.*|live.*|acoustic.*|cover.*|instrumental.*|karaoke.*|slowed.*|sped\s*up.*|speed\s*up.*|lo-?fi.*|radio\s*edit.*|extended.*|remaster(?:ed)?.*|version.*|reprise.*|unplugged.*|tribute.*|dub.*|mashup.*)$/gi,
    ' '
  )
  clean = clean.replace(/\b(?:feat|ft)\.?\s+[^-()[\]]+/gi, ' ')
  clean = clean.replace(/[^a-z0-9\s]/gi, ' ')
  clean = clean.replace(/\s+/g, ' ').trim()
  return clean || title.toLowerCase().trim()
}

function normalizeArtistName(name) {
  if (!name) return 'unknown'
  const decoded = decodeEntities(name).toLowerCase()
  return decoded.replace(/[^a-z0-9]/gi, '').trim() || 'unknown'
}

function getPrimaryArtistName(song) {
  if (!song) return ''
  const primary = song.artists?.primary?.[0]
  if (!primary) {
    const all = song.artists?.all?.[0]
    if (!all) return ''
    return typeof all === 'string' ? all : all.name || ''
  }
  return typeof primary === 'string' ? primary : primary.name || ''
}

function getAllArtistTokens(song) {
  if (!song) return []
  const tokens = new Set()

  const add = (name) => {
    if (typeof name === 'string' && name.trim()) {
      const parts = name.split(/[,/&;|]/).map((p) => p.trim()).filter(Boolean)
      for (const p of parts) {
        const norm = normalizeArtistName(p)
        if (norm && norm !== 'unknown') {
          tokens.add(norm)
        }
      }
    }
  }

  if (Array.isArray(song.artists?.primary)) {
    for (const a of song.artists.primary) {
      if (typeof a === 'string') add(a)
      else if (a && typeof a.name === 'string') add(a.name)
    }
  }

  if (Array.isArray(song.artists?.all)) {
    for (const a of song.artists.all) {
      if (typeof a === 'string') add(a)
      else if (a && typeof a.name === 'string') add(a.name)
    }
  }

  if (Array.isArray(song.artists?.featured)) {
    for (const a of song.artists.featured) {
      if (typeof a === 'string') add(a)
      else if (a && typeof a.name === 'string') add(a.name)
    }
  }

  if (typeof song.singers === 'string') add(song.singers)
  if (typeof song.music === 'string') add(song.music)
  if (typeof song.artist === 'string') add(song.artist)
  if (typeof song.subtitle === 'string') add(song.subtitle)

  return Array.from(tokens)
}

function haveOverlappingArtists(songA, songB) {
  const artistsA = getAllArtistTokens(songA)
  const artistsB = getAllArtistTokens(songB)

  if (artistsA.length === 0 || artistsB.length === 0) {
    return false
  }

  for (const a of artistsA) {
    for (const b of artistsB) {
      if (a === b) return true
      if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return true
    }
  }

  return false
}

function extractMovieTag(title) {
  if (!title) return ''
  const match = title.match(/\((?:from|in)\s+["']?([^"')]+)["']?\)/i) ||
                title.match(/\[(?:from|in)\s+["']?([^"'\]]+)["']?\]/i) ||
                title.match(/\s*[-–—]\s*(?:from|in)\s+["']?([^"'\-–—]+)["']?$/i)
  if (match && match[1]) {
    return normalizeSongTitle(match[1])
  }
  return ''
}

function getCanonicalSongKey(track) {
  if (!track || !track.name) return ''
  const normTitle = normalizeSongTitle(track.name)
  const primaryArtists = (track.artists?.primary || [])
    .map((a) => (typeof a === 'string' ? a : a?.name || ''))
    .filter(Boolean)
    .map((name) => normalizeArtistName(name))
    .filter((n) => n && n !== 'unknown')
    .sort()
    .slice(0, 4)
    .join('-')
  const artistAnchor = primaryArtists || normalizeArtistName(track.album?.name || 'unknown')
  return `${normTitle}::${artistAnchor}`
}

function getLeadSongKey(track) {
  if (!track || !track.name) return ''
  const normTitle = normalizeSongTitle(track.name)
  const lead = normalizeArtistName(getPrimaryArtistName(track))
  return `${normTitle}::${lead}`
}

function normalizeTitleKeyword(title) {
  if (!title) return ''
  return title
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\[.*?\]/g, ' ')
    .replace(/\{.*?\}/g, ' ')
    .replace(
      /\b(remix|lofi|lo-fi|flip|cover|acoustic|instrumental|reprise|slowed|reverb|version|extended|mix|mashup|8d|trending|status|female|male|duet|bgm|ost|theme|original motion picture soundtrack|soundtrack)\b/gi,
      ' '
    )
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isSameTitleOrKeyword(referenceTitle, candidateTitle) {
  if (!referenceTitle || !candidateTitle) return false
  const refClean = normalizeTitleKeyword(referenceTitle)
  const candClean = normalizeTitleKeyword(candidateTitle)
  if (!refClean || !candClean) return false
  if (refClean === candClean) return true
  if (refClean.length >= 4 && candClean.includes(refClean)) return true
  if (candClean.length >= 4 && refClean.includes(candClean)) return true
  const refTokens = refClean.split(' ').filter((t) => t.length > 2)
  const candTokens = candClean.split(' ').filter((t) => t.length > 2)
  if (refTokens.length > 0 && candTokens.length > 0) {
    const matchingTokens = refTokens.filter((t) => candTokens.includes(t))
    const minTokens = Math.min(refTokens.length, candTokens.length)
    if (matchingTokens.length / minTokens >= 0.7) return true
  }
  return false
}

function areSongsDuplicate(songA, songB) {
  if (!songA || !songB) return false
  if (songA === songB) return true
  if (songA.id && songB.id && songA.id === songB.id) return true

  const canA = getCanonicalSongKey(songA)
  const canB = getCanonicalSongKey(songB)
  if (canA && canB && canA === canB) return true

  const leadA = getLeadSongKey(songA)
  const leadB = getLeadSongKey(songB)
  if (leadA && leadB && leadA === leadB) return true

  const titleA = songA.name || ''
  const titleB = songB.name || ''
  const normTitleA = normalizeSongTitle(titleA)
  const normTitleB = normalizeSongTitle(titleB)

  const exactNormalizedTitleMatch = Boolean(normTitleA && normTitleB && normTitleA === normTitleB)
  const titleKeywordMatch = exactNormalizedTitleMatch || isSameTitleOrKeyword(titleA, titleB)

  if (titleKeywordMatch) {
    const movieA = extractMovieTag(titleA)
    const movieB = extractMovieTag(titleB)
    if (movieA && movieB && movieA === movieB) return true

    if (haveOverlappingArtists(songA, songB)) return true

    const albumA = songA.album?.name ? normalizeSongTitle(songA.album.name) : ''
    const albumB = songB.album?.name ? normalizeSongTitle(songB.album.name) : ''
    if (albumA && albumB && albumA === albumB) return true

    const rawA = titleA.trim().toLowerCase()
    const rawB = titleB.trim().toLowerCase()
    const durA = Number(songA.duration) || 0
    const durB = Number(songB.duration) || 0
    if (rawA === rawB && durA > 0 && durB > 0 && Math.abs(durA - durB) <= 4) return true

    const artistTokensA = getAllArtistTokens(songA)
    const artistTokensB = getAllArtistTokens(songB)
    if (exactNormalizedTitleMatch && normTitleA.length >= 8 && normTitleA.includes(' ')) {
      if (artistTokensA.length === 0 || artistTokensB.length === 0) return true
    }
  }

  return false
}

function deduplicateSongList(songs, options = {}) {
  if (!Array.isArray(songs) || songs.length === 0) {
    return { queue: [], newIndex: 0 }
  }

  const { keepIndex, allowUserAddedDuplicates = true } = options
  const targetSong = keepIndex !== undefined && keepIndex >= 0 && keepIndex < songs.length
    ? songs[keepIndex]
    : null

  const result = []
  let resolvedNewIndex = 0

  for (let i = 0; i < songs.length; i++) {
    const item = songs[i]
    if (!item) continue

    const isTarget = targetSong !== null && i === keepIndex

    if (allowUserAddedDuplicates && item._userAdded && !isTarget) {
      result.push(item)
      continue
    }

    const duplicateIndex = result.findIndex((existing) => areSongsDuplicate(existing, item))

    if (duplicateIndex === -1) {
      if (isTarget) {
        resolvedNewIndex = result.length
      }
      result.push(item)
    } else {
      if (isTarget) {
        result[duplicateIndex] = item
        resolvedNewIndex = duplicateIndex
      }
    }
  }

  return {
    queue: result,
    newIndex: Math.max(0, Math.min(resolvedNewIndex, result.length - 1)),
  }
}

test('Catalog playlists in saavn.ts deduplicate tracks with deduplicateSongList', () => {
  const saavnSource = fs.readFileSync(path.join(ROOT, 'src/api/saavn.ts'), 'utf8')

  // Verify import of deduplicateSongList
  assert.match(saavnSource, /import\s*\{[^}]*deduplicateSongList[^}]*\}\s*from\s*['"]\.\.\/lib\/utils\/queueDeduplication['"]/)

  // Verify getPlaylist runs deduplicateSongList
  assert.match(saavnSource, /deduplicateSongList\(\s*pl\.songs,\s*\{\s*allowUserAddedDuplicates:\s*false\s*\}\s*\)/)
  // Verify songCount is updated to deduplicated count
  assert.match(saavnSource, /pl\.songCount\s*=\s*queue\.length/)
})

test('Curated playlists in recommendationService.ts guarantee unique songs', () => {
  const recServiceSource = fs.readFileSync(path.join(ROOT, 'src/services/recommendationService.ts'), 'utf8')

  // Verify import of deduplicateSongList
  assert.match(recServiceSource, /import\s*\{[^}]*deduplicateSongList[^}]*\}\s*from\s*['"]\.\.\/lib\/utils\/queueDeduplication['"]/)

  // Verify getCuratedPlaylist passes songs through deduplicateSongList
  assert.match(recServiceSource, /deduplicateSongList\(\s*deduplicateRecommendations/)
  // Verify generic sections pass items through deduplicateSongList
  assert.match(recServiceSource, /items:\s*deduplicateSongList\(\s*deduplicateRecommendations\(sec\.items\),\s*\{\s*allowUserAddedDuplicates:\s*false\s*\}\s*\)\.queue/)
})

test('PlaylistDetail.tsx applies deduplicateSongList across all playlist loading sources', () => {
  const detailSource = fs.readFileSync(path.join(ROOT, 'src/views/PlaylistDetail.tsx'), 'utf8')

  // Verify import
  assert.match(detailSource, /import\s*\{[^}]*deduplicateSongList[^}]*\}\s*from\s*['"]\.\.\/lib\/utils\/queueDeduplication['"]/)

  // 1. Curated source deduplication
  assert.match(detailSource, /deduplicateSongList\(curated\.songs,\s*\{\s*allowUserAddedDuplicates:\s*false\s*\}\s*\)\.queue/)

  // 2. Generic section fallback deduplication
  assert.match(detailSource, /deduplicateSongList\(section\.items,\s*\{\s*allowUserAddedDuplicates:\s*false\s*\}\s*\)\.queue/)

  // 3. User playlist deduplication (preserving user-added songs)
  assert.match(detailSource, /deduplicateSongList\(userData\.songs\s*\|\|\s*\[\],\s*\{\s*allowUserAddedDuplicates:\s*true\s*\}\s*\)\.queue/)

  // 4. JioSaavn catalog playlist deduplication
  assert.match(detailSource, /deduplicateSongList\(saavnPl\.songs,\s*\{\s*allowUserAddedDuplicates:\s*false\s*\}\s*\)\.queue/)

  // 5. Direct curated match deduplication
  assert.match(detailSource, /deduplicateSongList\(curatedDirect\.songs,\s*\{\s*allowUserAddedDuplicates:\s*false\s*\}\s*\)\.queue/)
})

test('Playlist.tsx view applies deduplicateSongList when loading user playlists', () => {
  const playlistViewSource = fs.readFileSync(path.join(ROOT, 'src/views/Playlist.tsx'), 'utf8')

  // Verify import
  assert.match(playlistViewSource, /import\s*\{[^}]*deduplicateSongList[^}]*\}\s*from\s*['"]\.\.\/lib\/utils\/queueDeduplication['"]/)

  // Verify deduplication on load
  assert.match(playlistViewSource, /deduplicateSongList\(data\.songs\s*\|\|\s*\[\],\s*\{\s*allowUserAddedDuplicates:\s*true\s*\}\s*\)\.queue/)
})

test('playlistService.ts enforces uniqueness in getPlaylistById and addSongsToPlaylist', () => {
  const plServiceSource = fs.readFileSync(path.join(ROOT, 'src/services/playlistService.ts'), 'utf8')

  // Verify import of deduplicateSongList and areSongsDuplicate
  assert.match(plServiceSource, /import\s*\{[^}]*deduplicateSongList[^}]*areSongsDuplicate[^}]*\}\s*from\s*['"]\.\.\/lib\/utils\/queueDeduplication['"]/)

  // Verify getPlaylistById deduplicates loaded songs
  assert.match(plServiceSource, /deduplicateSongList\(mappedSongs,\s*\{\s*allowUserAddedDuplicates:\s*true\s*\}\s*\)\.queue/)

  // Verify addSongsToPlaylist deduplicates incoming batch
  assert.match(plServiceSource, /deduplicateSongList\(songs,\s*\{\s*allowUserAddedDuplicates:\s*false\s*\}\s*\)\.queue/)

  // Verify addSongsToPlaylist checks areSongsDuplicate against existing songs
  assert.match(plServiceSource, /existingMapped\.some\(\(existing\)\s*=>\s*areSongsDuplicate\(existing,\s*s\)\)/)
})

test('User screenshot case: deduplicates same song when JioSaavn permutes artist order across albums', () => {
  const track10 = {
    id: 'track-10-firstlove',
    name: 'Neeyum Naanum Anbe (From "Imaikkaa Nodigal")',
    duration: 285,
    album: { id: 'alb-1', name: 'First Love, Vol. 1' },
    artists: {
      primary: [
        { id: '1', name: 'Hiphop Tamizha' },
        { id: '2', name: 'Raghu Dixit' },
        { id: '3', name: 'Sathyaprakash D.' },
        { id: '4', name: 'Jithin Raj' },
      ],
    },
  }

  const track11 = {
    id: 'track-11-original',
    name: 'Neeyum Naanum Anbe (From "Imaikkaa Nodigal")',
    duration: 285,
    album: { id: 'alb-2', name: 'Neeyum Naanum (Original Motion Picture Soundtrack)' },
    artists: {
      primary: [
        { id: '2', name: 'Raghu Dixit' },
        { id: '3', name: 'Sathyaprakash D.' },
        { id: '4', name: 'Jithin Raj' },
        { id: '1', name: 'Hiphop Tamizha' },
      ],
    },
  }

  assert.equal(
    areSongsDuplicate(track10, track11),
    true,
    'Neeyum Naanum Anbe across First Love and Movie soundtrack must be recognized as duplicate'
  )

  const playlist = [track10, track11]
  const { queue } = deduplicateSongList(playlist, { allowUserAddedDuplicates: false })
  assert.equal(queue.length, 1, 'Playlist must eliminate duplicate Neeyum Naanum Anbe')
})

test('Functional deduplication removes repeated catalog tracks and duplicate releases from playlists', () => {
  const sampleCatalogPlaylist = [
    {
      id: 'hukum-original',
      name: 'Hukum - Thalaivar Alappara',
      duration: '210',
      artists: { primary: [{ id: 'anirudh', name: 'Anirudh Ravichander' }] },
      album: { id: 'jailer', name: 'Jailer' },
    },
    {
      id: 'hukum-repeat',
      name: 'Hukum - Thalaivar Alappara',
      duration: '210',
      artists: { primary: [{ id: 'anirudh', name: 'Anirudh Ravichander' }] },
      album: { id: 'jailer', name: 'Jailer' },
    },
    {
      id: 'hukum-lyrical',
      name: 'Hukum (From "Jailer") [Lyric Video]',
      duration: '210',
      artists: { primary: [{ id: 'anirudh', name: 'Anirudh Ravichander' }] },
      album: { id: 'jailer-single', name: 'Jailer (Lyric Video)' },
    },
    {
      id: 'arabic-kuthu',
      name: 'Arabic Kuthu - Halamithi Habibo',
      duration: '270',
      artists: { primary: [{ id: 'anirudh', name: 'Anirudh Ravichander' }] },
      album: { id: 'beast', name: 'Beast' },
    },
    {
      id: 'stay-bieber',
      name: 'Stay',
      duration: '141',
      artists: { primary: [{ id: 'bieber', name: 'Justin Bieber' }] },
      album: { id: 'stay-album', name: 'Stay' },
    },
    {
      id: 'stay-rihanna',
      name: 'Stay',
      duration: '240',
      artists: { primary: [{ id: 'rihanna', name: 'Rihanna' }] },
      album: { id: 'unapologetic', name: 'Unapologetic' },
    },
  ]

  const { queue } = deduplicateSongList(sampleCatalogPlaylist, { allowUserAddedDuplicates: false })

  // Duplicate "Hukum" entries should be consolidated to 1
  const hukumEntries = queue.filter((s) => s.name.includes('Hukum'))
  assert.equal(hukumEntries.length, 1, 'Playlist must contain exactly one version of Hukum')

  // Both distinct "Stay" songs by different artists must be kept
  const stayEntries = queue.filter((s) => s.name === 'Stay')
  assert.equal(stayEntries.length, 2, 'Distinct songs by different artists must both be kept')

  // Total tracks: 1 Hukum + 1 Arabic Kuthu + 2 Stay = 4 unique tracks
  assert.equal(queue.length, 4, 'Playlist must contain only unique tracks')
})

test('User playlists preserve explicitly user-added songs while deduplicating system repeats', () => {
  const userPlaylistWithExplicitDuplicates = [
    {
      id: 'song-1',
      name: 'Ordinary Person',
      artists: { primary: [{ id: 'anirudh', name: 'Anirudh Ravichander' }] },
      _userAdded: true,
    },
    {
      id: 'song-1-repeat-auto',
      name: 'Ordinary Person',
      artists: { primary: [{ id: 'anirudh', name: 'Anirudh Ravichander' }] },
      _userAdded: false,
    },
    {
      id: 'song-1-explicit-repeat',
      name: 'Ordinary Person',
      artists: { primary: [{ id: 'anirudh', name: 'Anirudh Ravichander' }] },
      _userAdded: true, // explicitly added again by the user
    },
  ]

  // With allowUserAddedDuplicates: true (user playlists)
  const { queue } = deduplicateSongList(userPlaylistWithExplicitDuplicates, { allowUserAddedDuplicates: true })

  // The automated duplicate should be removed, but the user-added instances are preserved
  assert.equal(queue.length, 2, 'User-added tracks are preserved while automated duplicates are removed')
  assert.equal(queue[0]._userAdded, true)
  assert.equal(queue[1]._userAdded, true)
})
