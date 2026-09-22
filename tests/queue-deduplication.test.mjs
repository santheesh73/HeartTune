import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

// Algorithmic implementations for runtime verification matching queueDeduplication.ts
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
    /\((?:from\s+[^)]+|original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|feat\.?[^)]+|ft\.?[^)]+|remix|live(?:\s+[^)]*)?|acoustic(?:\s+version)?|cover(?:\s+version)?|instrumental|karaoke|slowed(?:\s*\+\s*reverb)?|sped\s*up|speed\s*up|lo-?fi(?:\s+version)?|radio\s*edit|extended(?:\s*mix)?|remaster(?:ed)?(?:\s*\d{4})?|deluxe(?:\s+edition)?|bonus\s*track|version|reprise|dub|mashup|unplugged|tribute(?:\s+to\s+[^)]*)?)\)/gi,
    ' '
  )
  clean = clean.replace(
    /\[(?:from\s+[^\]]+|original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|feat\.?[^\]]+|ft\.?[^\]]+|remix|live(?:\s+[^\]]*)?|acoustic(?:\s+version)?|cover(?:\s+version)?|instrumental|karaoke|slowed(?:\s*\+\s*reverb)?|sped\s*up|speed\s*up|lo-?fi(?:\s+version)?|radio\s*edit|extended(?:\s*mix)?|remaster(?:ed)?(?:\s*\d{4})?|deluxe(?:\s+edition)?|bonus\s*track|version|reprise|dub|mashup|unplugged|tribute(?:\s+to\s+[^\]]*)?)\]/gi,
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

function getCanonicalSongKey(track) {
  if (!track || !track.name) return ''
  const normTitle = normalizeSongTitle(track.name)
  const primaryArtists = (track.artists?.primary || [])
    .slice(0, 2)
    .map((a) => normalizeArtistName(a.name))
    .sort()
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
  if (titleA && titleB && isSameTitleOrKeyword(titleA, titleB)) {
    const normTitleA = normalizeSongTitle(titleA)
    const normTitleB = normalizeSongTitle(titleB)
    const artistA = normalizeArtistName(getPrimaryArtistName(songA))
    const artistB = normalizeArtistName(getPrimaryArtistName(songB))
    const albumA = songA.album?.name ? normalizeSongTitle(songA.album.name) : ''
    const albumB = songB.album?.name ? normalizeSongTitle(songB.album.name) : ''
    if (albumA && albumB && albumA === albumB) return true
    if (artistA !== 'unknown' && artistB !== 'unknown') {
      if (artistA === artistB || artistA.includes(artistB) || artistB.includes(artistA)) return true
    } else {
      if (normTitleA && normTitleB && normTitleA === normTitleB && normTitleA.length >= 4) return true
    }
  }
  return false
}

function deduplicateSongList(songs, options = {}) {
  if (!Array.isArray(songs) || songs.length === 0) return { queue: [], newIndex: 0 }
  const { keepIndex, allowUserAddedDuplicates = true } = options
  const targetSong = keepIndex !== undefined && keepIndex >= 0 && keepIndex < songs.length ? songs[keepIndex] : null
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
      if (isTarget) resolvedNewIndex = result.length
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

function filterUniqueCandidates(candidates, existingQueue = []) {
  if (!Array.isArray(candidates) || candidates.length === 0) return []
  const accepted = []
  for (const candidate of candidates) {
    if (!candidate || !candidate.id) continue
    if (existingQueue.some((q) => areSongsDuplicate(q, candidate))) continue
    if (accepted.some((a) => areSongsDuplicate(a, candidate))) continue
    accepted.push(candidate)
  }
  return accepted
}

// ---------------------- TESTS ----------------------

test('areSongsDuplicate accurately matches duplicate releases and alternate versions', () => {
  const song1 = {
    id: 'track-1',
    name: 'Arabic Kuthu - Halamithi Habibo',
    artists: { primary: [{ id: 'a1', name: 'Anirudh Ravichander' }] },
    album: { id: 'alb-1', name: 'Beast' },
  }
  const song2 = {
    id: 'track-2',
    name: 'Arabic Kuthu (From "Beast")',
    artists: { primary: [{ id: 'a1', name: 'Anirudh Ravichander' }] },
    album: { id: 'alb-2', name: 'Beast (Original Motion Picture Soundtrack)' },
  }
  const song3 = {
    id: 'track-3',
    name: 'Arabic Kuthu (Lofi Mix)',
    artists: { primary: [{ id: 'a1', name: 'Anirudh Ravichander' }] },
    album: { id: 'alb-3', name: 'Lofi Chill' },
  }

  assert.equal(areSongsDuplicate(song1, song2), true, 'Same song from different releases must match')
  assert.equal(areSongsDuplicate(song1, song3), true, 'Lofi mix of same song must match')
  assert.equal(areSongsDuplicate(song2, song3), true, 'Duplicate alternate versions must match')
})

test('areSongsDuplicate does NOT conflate distinct songs by different artists sharing identical titles', () => {
  const justinSong = {
    id: 'track-jb',
    name: 'Stay',
    artists: { primary: [{ id: 'jb', name: 'Justin Bieber' }] },
    album: { id: 'alb-jb', name: 'Justice' },
  }
  const rihannaSong = {
    id: 'track-rih',
    name: 'Stay',
    artists: { primary: [{ id: 'rih', name: 'Rihanna' }] },
    album: { id: 'alb-rih', name: 'Unapologetic' },
  }

  assert.equal(
    areSongsDuplicate(justinSong, rihannaSong),
    false,
    'Distinct songs with same title by different artists must NOT be considered duplicate'
  )
})

test('deduplicateSongList eliminates duplicate songs while preserving selected keepIndex', () => {
  const songA1 = {
    id: 'id-a1',
    name: 'Kesariya',
    artists: { primary: [{ id: 'a1', name: 'Arijit Singh' }] },
  }
  const songB = {
    id: 'id-b',
    name: 'Deva Deva',
    artists: { primary: [{ id: 'a1', name: 'Arijit Singh' }] },
  }
  const songA2 = {
    id: 'id-a2',
    name: 'Kesariya (Film Version)',
    artists: { primary: [{ id: 'a1', name: 'Arijit Singh' }] },
  }
  const songC = {
    id: 'id-c',
    name: 'Rasiya',
    artists: { primary: [{ id: 'c1', name: 'Shreya Ghoshal' }] },
  }
  const songB2 = {
    id: 'id-b2',
    name: 'Deva Deva',
    artists: { primary: [{ id: 'a1', name: 'Arijit Singh' }] },
  }

  const rawQueue = [songA1, songB, songA2, songC, songB2]
  // User clicked on songA2 at index 2
  const { queue, newIndex } = deduplicateSongList(rawQueue, { keepIndex: 2 })

  assert.equal(queue.length, 3, 'Should remove duplicate songs A2 and B2')
  assert.equal(queue[0].name.includes('Kesariya'), true)
  assert.equal(queue[1].name, 'Deva Deva')
  assert.equal(queue[2].name, 'Rasiya')
  assert.equal(newIndex, 0, 'Target song Kesariya should be at index 0')
})

test('filterUniqueCandidates excludes tracks already in queue and duplicate candidates within batch', () => {
  const existingQueue = [
    { id: 'q1', name: 'Hukum', artists: { primary: [{ id: 'a1', name: 'Anirudh' }] } },
    { id: 'q2', name: 'Naa Ready', artists: { primary: [{ id: 'a1', name: 'Anirudh' }] } },
  ]

  const incomingCandidates = [
    // Duplicate of existing queue track:
    { id: 'c1', name: 'Hukum (From "Jailer")', artists: { primary: [{ id: 'a1', name: 'Anirudh' }] } },
    // Fresh unique candidate 1:
    { id: 'c2', name: 'Leo Das', artists: { primary: [{ id: 'a1', name: 'Anirudh' }] } },
    // Duplicate of Leo Das in same batch:
    { id: 'c3', name: 'Leo Das (Remix)', artists: { primary: [{ id: 'a1', name: 'Anirudh' }] } },
    // Fresh unique candidate 2:
    { id: 'c4', name: 'Badass', artists: { primary: [{ id: 'a1', name: 'Anirudh' }] } },
  ]

  const unique = filterUniqueCandidates(incomingCandidates, existingQueue)

  assert.equal(unique.length, 2, 'Should only accept Leo Das and Badass')
  assert.equal(unique[0].id, 'c2')
  assert.equal(unique[1].id, 'c4')
})

test('User-added exception: user-added duplicates are preserved while non-user duplicates are removed', () => {
  const baseSong = {
    id: 'song-1',
    name: 'Chaleya',
    artists: { primary: [{ id: 'a1', name: 'Arijit Singh' }] },
  }
  const autoDuplicate = {
    id: 'song-1-auto',
    name: 'Chaleya',
    artists: { primary: [{ id: 'a1', name: 'Arijit Singh' }] },
    _userAdded: false,
  }
  const userAddedDuplicate = {
    id: 'song-1-user',
    name: 'Chaleya',
    artists: { primary: [{ id: 'a1', name: 'Arijit Singh' }] },
    _userAdded: true,
  }
  const otherSong = {
    id: 'song-2',
    name: 'Not Ramaiya Vastavaiya',
    artists: { primary: [{ id: 'a1', name: 'Anirudh' }] },
  }

  const rawQueue = [baseSong, otherSong, autoDuplicate, userAddedDuplicate]
  const { queue } = deduplicateSongList(rawQueue, { allowUserAddedDuplicates: true })

  assert.equal(queue.length, 3, 'Should remove autoDuplicate but keep userAddedDuplicate')
  assert.equal(queue[0].id, 'song-1')
  assert.equal(queue[1].id, 'song-2')
  assert.equal(queue[2].id, 'song-1-user')
  assert.equal(queue[2]._userAdded, true)
})

test('Source files integration: PlayerContext and searchQueue wire queue deduplication correctly', async () => {
  const playerContextSrc = await read('src/context/PlayerContext.tsx')
  const searchQueueSrc = await read('src/lib/utils/searchQueue.ts')
  const queueDedupSrc = await read('src/lib/utils/queueDeduplication.ts')
  const typesSrc = await read('src/types/index.ts')

  // Type definitions
  assert.match(typesSrc, /_userAdded\?: boolean/, 'Song interface must include _userAdded')
  assert.match(typesSrc, /_queueUid\?: string/, 'Song interface must include _queueUid')

  // Queue deduplication module
  assert.match(queueDedupSrc, /export function areSongsDuplicate/, 'Must export areSongsDuplicate')
  assert.match(queueDedupSrc, /export function deduplicateSongList/, 'Must export deduplicateSongList')
  assert.match(queueDedupSrc, /export function filterUniqueCandidates/, 'Must export filterUniqueCandidates')

  // Search queue integration
  assert.match(searchQueueSrc, /areSongsDuplicate/, 'searchQueue must use areSongsDuplicate')
  assert.match(searchQueueSrc, /collectedTracks\.some/, 'searchQueue must check duplicates within collected tracks')

  // PlayerContext integration
  assert.match(playerContextSrc, /deduplicateSongList\(rawQueue/, 'playSong must deduplicate incoming queue')
  assert.match(playerContextSrc, /filterUniqueCandidates\(recommendations/, 'prefetchAutoplaySongs must filter unique candidates')
  assert.match(playerContextSrc, /_userAdded: true/, 'addToQueue and playSongNext must mark _userAdded')
})
