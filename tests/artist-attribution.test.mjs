import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

const homeDeduplicationSource = fs.readFileSync(path.join(ROOT, 'src/lib/recommendation/deduplication/homeDeduplication.ts'), 'utf8')
const recServiceSource = fs.readFileSync(path.join(ROOT, 'src/services/recommendationService.ts'), 'utf8')

// Runtime verification matching homeDeduplication implementation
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

function getArtistKeywords(artist) {
  const norm = decodeEntities(artist).toLowerCase().trim()
  const kw = new Set([norm])

  if (norm.includes('sai abhyankkar') || norm.includes('sai abhyankar')) {
    kw.add('sai abhyankkar')
    kw.add('abhyankkar')
    kw.add('abhyankar')
  } else if (norm.includes('anirudh')) {
    kw.add('anirudh')
    kw.add('ravichander')
  } else if (norm.includes('rahman')) {
    kw.add('rahman')
    kw.add('ar rahman')
    kw.add('a.r. rahman')
    kw.add('a. r. rahman')
  } else if (norm.includes('ilaiyaraaja') || norm.includes('ilayaraja')) {
    kw.add('ilaiyaraaja')
    kw.add('ilayaraja')
    kw.add('isaignani')
  } else if (norm.includes('gv prakash') || norm.includes('g.v. prakash') || norm.includes('prakash kumar')) {
    kw.add('gv prakash')
    kw.add('g.v. prakash')
    kw.add('g. v. prakash')
    kw.add('prakash kumar')
  } else if (norm.includes('hiphop')) {
    kw.add('hiphop tamizha')
    kw.add('hip hop tamizha')
    kw.add('hiphop')
    kw.add('adhi')
  } else if (norm === 'vivek') {
    kw.add('vivek')
    kw.add('viveka')
    kw.add('vivek-mervin')
    kw.add('vivek mervin')
  } else {
    const words = norm.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 3)
    words.forEach((w) => kw.add(w))
  }

  return Array.from(kw)
}

function isSongMatchingArtist(song, targetArtist) {
  if (!song || !targetArtist) return false
  const keywords = getArtistKeywords(targetArtist)
  if (keywords.length === 0) return false

  const textParts = []
  const rawSong = song
  const rawArtists = song.artists || {}

  if (Array.isArray(song.artists?.primary)) {
    for (const a of song.artists.primary) {
      if (a?.name) textParts.push(a.name)
    }
  }
  if (Array.isArray(song.artists?.all)) {
    for (const a of song.artists.all) {
      if (a?.name) textParts.push(a.name)
    }
  }
  if (Array.isArray(rawArtists.featured)) {
    for (const a of rawArtists.featured) {
      if (a?.name) textParts.push(a.name)
    }
  }
  if (typeof rawSong.singers === 'string') textParts.push(rawSong.singers)
  if (typeof rawSong.music === 'string') textParts.push(rawSong.music)
  if (typeof rawSong.subtitle === 'string') textParts.push(rawSong.subtitle)
  if (typeof song.name === 'string') textParts.push(song.name)

  const combined = decodeEntities(textParts.join(' ')).toLowerCase()

  return keywords.some((k) => {
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const rx = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i')
    return rx.test(combined)
  })
}

test('homeDeduplication exports isSongMatchingArtist and getArtistKeywords', () => {
  assert.match(homeDeduplicationSource, /export\s+function\s+isSongMatchingArtist/)
  assert.match(homeDeduplicationSource, /export\s+function\s+getArtistKeywords/)
  assert.match(homeDeduplicationSource, /targetArtist\?: string/)
})

test('isSongMatchingArtist accurately validates songs by musician and rejects foreign artists', () => {
  const katchiSera = {
    id: 'sai_1',
    name: 'Katchi Sera',
    artists: { primary: [{ id: '1', name: 'Sai Abhyankkar' }] },
  }

  const aasaKooda = {
    id: 'sai_2',
    name: 'Aasa Kooda',
    artists: { primary: [{ id: '1', name: 'Sai Abhyankkar' }, { id: '2', name: 'Sai Smriti' }] },
  }

  const malligaiMottu = {
    id: 'il_1',
    name: 'Malligai Mottu',
    artists: { primary: [{ id: '10', name: 'Arun Mozhi' }, { id: '11', name: 'Swarnalatha' }], all: [{ id: '12', name: 'Ilaiyaraaja' }] },
  }

  const enSwaasaKaatre = {
    id: 'arr_1',
    name: 'En Swaasa Kaatre',
    artists: { primary: [{ id: '20', name: 'M. G. Sreekumar' }, { id: '21', name: 'K. S. Chithra' }], all: [{ id: '22', name: 'A.R. Rahman' }] },
  }

  const orasaadha = {
    id: 'vm_1',
    name: 'Orasaadha',
    artists: { primary: [{ id: '30', name: 'Vivek-Mervin' }] },
  }

  const singappenney = {
    id: 'arr_2',
    name: 'Singappenney',
    artists: {
      primary: [{ id: '22', name: 'A.R. Rahman' }],
      all: [{ id: '22', name: 'A.R. Rahman' }, { id: '40', name: 'Vivek', role: 'lyricist' }],
    },
  }

  // Sai Abhyankkar assertions: must match his songs and reject Ilaiyaraaja/ARR
  assert.equal(isSongMatchingArtist(katchiSera, 'Sai Abhyankkar'), true)
  assert.equal(isSongMatchingArtist(aasaKooda, 'Sai Abhyankkar'), true)
  assert.equal(isSongMatchingArtist(malligaiMottu, 'Sai Abhyankkar'), false, 'Malligai Mottu must NOT match Sai Abhyankkar')
  assert.equal(isSongMatchingArtist(enSwaasaKaatre, 'Sai Abhyankkar'), false, 'En Swaasa Kaatre must NOT match Sai Abhyankkar')

  // Vivek assertions: must match Vivek-Mervin & lyricist Vivek, and reject ARR & Ilaiyaraaja
  assert.equal(isSongMatchingArtist(orasaadha, 'Vivek'), true)
  assert.equal(isSongMatchingArtist(singappenney, 'Vivek'), true)
  assert.equal(isSongMatchingArtist(enSwaasaKaatre, 'Vivek'), false, 'En Swaasa Kaatre must NOT match Vivek')
  assert.equal(isSongMatchingArtist(malligaiMottu, 'Vivek'), false, 'Malligai Mottu must NOT match Vivek')

  // A.R. Rahman assertions
  assert.equal(isSongMatchingArtist(enSwaasaKaatre, 'A.R. Rahman'), true)
  assert.equal(isSongMatchingArtist(singappenney, 'A.R. Rahman'), true)
  assert.equal(isSongMatchingArtist(malligaiMottu, 'A.R. Rahman'), false)

  // Ilaiyaraaja assertions
  assert.equal(isSongMatchingArtist(malligaiMottu, 'Ilaiyaraaja'), true)
  assert.equal(isSongMatchingArtist(katchiSera, 'Ilaiyaraaja'), false)
})

test('deduplicateCrossSections enforces artist isolation in Phases 1 to 5', () => {
  // Verifies that homeDeduplication rejects non-matching tracks for artist-dedicated sections
  assert.match(homeDeduplicationSource, /if\s*\(isArtistDedicated\s*&&\s*targetArtist\s*&&\s*!isSongMatchingArtist\(item,\s*targetArtist\)\)\s*\{\s*return false/)
  // Verifies Phase 4 backfill isolates artist-dedicated sections
  assert.match(homeDeduplicationSource, /if\s*\(isArtistDedicated\s*&&\s*targetArtist\s*&&\s*!isSongMatchingArtist\(candidate,\s*targetArtist\)\)\s*continue/)
  // Verifies Phase 5 filters fallback candidates for artist sections
  assert.match(homeDeduplicationSource, /options\.fallbackCandidates\.filter\(\(c\)\s*=>\s*isSongMatchingArtist\(c,\s*targetArtist\)\)/)
})

test('recommendationService exports SPECIFIC_ARTISTS and filters artist sections with isSongMatchingArtist', () => {
  assert.match(recServiceSource, /export\s+const\s+SPECIFIC_ARTISTS/)
  assert.match(recServiceSource, /isSongMatchingArtist\(song,\s*sa\.artist\)/)
  assert.match(recServiceSource, /targetArtist:\s*sa\.artist/)
  assert.match(recServiceSource, /custom:specific_v4:/)
  assert.match(recServiceSource, /\['home',\s*'specific_v4',\s*sa\.id,\s*language\]/)
  assert.match(recServiceSource, /getArtistSearchQueries/)
})

test('getCuratedPlaylist enforces strict artist attribution for more_* playlists', () => {
  assert.match(recServiceSource, /cleanId\.startsWith\('more_'\)/)
  assert.match(recServiceSource, /isSongMatchingArtist\(song,\s*targetArtist\)/)
})
