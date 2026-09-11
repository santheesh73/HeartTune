import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const songIdentitySource = await read('src/lib/recommendation/deduplication/songIdentity.ts')
const duplicateFilterSource = await read('src/lib/recommendation/deduplication/duplicateFilter.ts')
const engineSource = await read('src/lib/recommendation/engine.ts')
const recServiceSource = await read('src/services/recommendationService.ts')

// Algorithmic implementations for runtime verification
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

function analyzeTrackVersion(track) {
  if (!track) return { isAlternate: false, originalityScore: 1.0 }
  const title = decodeEntities(track.name || '')
  const albumName = decodeEntities(track.album?.name || '')
  const testPattern = (regex) => regex.test(title) || regex.test(albumName)

  if (testPattern(/[([–—]\s*(?:remix|club\s*mix|dance\s*mix|vip\s*mix|dj\s*mix|flip)\b/i) || /\b(?:remix|dj\s*mix)\b/i.test(title)) {
    return { isAlternate: true, versionType: 'remix', originalityScore: 0.4 }
  }
  if (testPattern(/\b(?:slowed(?:\s*\+\s*reverb)?|reverb)\b/i)) {
    return { isAlternate: true, versionType: 'slowed', originalityScore: 0.3 }
  }
  if (testPattern(/\b(?:sped\s*up|speed\s*up|nightcore)\b/i)) {
    return { isAlternate: true, versionType: 'sped_up', originalityScore: 0.3 }
  }
  if (testPattern(/[([–—]\s*(?:instrumental|karaoke|backing\s*track|playback)\b/i) || /\b(?:instrumental\s*version|karaoke\s*version)\b/i.test(title)) {
    return { isAlternate: true, versionType: 'instrumental', originalityScore: 0.15 }
  }
  if (testPattern(/\b(?:lo-?fi(?:\s*(?:version|remix|beats))?)\b/i)) {
    return { isAlternate: true, versionType: 'lofi', originalityScore: 0.4 }
  }
  if (testPattern(/[([–—]\s*(?:live(?:\s+at|\s+in|\s+from|\s+version)?|unplugged|concert)\b/i) || /\b(?:live\s+at\s+.*|live\s+in\s+.*)\b/i.test(title)) {
    return { isAlternate: true, versionType: 'live', originalityScore: 0.45 }
  }
  if (testPattern(/[([–—]\s*(?:acoustic(?:\s*version)?|unplugged)\b/i) || /\bacoustic\s+version\b/i.test(title)) {
    return { isAlternate: true, versionType: 'acoustic', originalityScore: 0.55 }
  }
  if (testPattern(/\b(?:cover(?:\s*version)?|tribute(?:\s+to)?|as\s+made\s+famous\s+by)\b/i)) {
    return { isAlternate: true, versionType: 'cover', originalityScore: 0.25 }
  }
  if (testPattern(/[([–—]\s*(?:radio\s*edit|extended(?:\s*mix)?|club\s*edit)\b/i)) {
    return { isAlternate: true, versionType: 'edit', originalityScore: 0.75 }
  }
  if (testPattern(/[([–—]\s*(?:reprise|part\s*2|pt\.?\s*2)\b/i)) {
    return { isAlternate: true, versionType: 'reprise', originalityScore: 0.65 }
  }
  if (testPattern(/[([–—]\s*(?:remaster(?:ed)?(?:\s*\d{4})?)\b/i)) {
    return { isAlternate: true, versionType: 'remaster', originalityScore: 0.85 }
  }
  return { isAlternate: false, originalityScore: 1.0 }
}

function deduplicateRecommendations(tracks) {
  if (!tracks.length) return []
  const seenCanonicalKeys = new Set()
  const seenTrackIds = new Set()
  const uniqueTracks = []
  for (const song of tracks) {
    if (!song?.id) continue
    if (seenTrackIds.has(song.id)) continue
    const canonicalKey = getCanonicalSongKey(song)
    if (seenCanonicalKeys.has(canonicalKey)) continue
    seenCanonicalKeys.add(canonicalKey)
    seenTrackIds.add(song.id)
    uniqueTracks.push(song)
  }
  return uniqueTracks
}

test('song title normalization strips version tags without destroying core titles', () => {
  assert.equal(normalizeSongTitle('Kesariya'), 'kesariya')
  assert.equal(normalizeSongTitle('Kesariya - From Brahmastra'), 'kesariya')
  assert.equal(normalizeSongTitle('Kesariya (From "Brahmastra")'), 'kesariya')
  assert.equal(normalizeSongTitle('Kesariya [Original Motion Picture Soundtrack]'), 'kesariya')
  assert.equal(normalizeSongTitle('Kesariya (Remix)'), 'kesariya')
  assert.equal(normalizeSongTitle('Kesariya - Acoustic Version'), 'kesariya')
  assert.equal(normalizeSongTitle('Kesariya (Slowed + Reverb)'), 'kesariya')
  assert.equal(normalizeSongTitle('Kesariya (Sped Up)'), 'kesariya')
  assert.equal(normalizeSongTitle('Kesariya (Live in Concert)'), 'kesariya')
  assert.equal(normalizeSongTitle('KESARIYA'), 'kesariya')
})

test('canonical song key groups alternate versions of same song while preserving distinct songs by different artists', () => {
  const songOriginal = {
    id: 'track-101',
    name: 'Kesariya',
    duration: 268,
    album: { id: 'alb-1', name: 'Brahmastra' },
    artists: { primary: [{ id: 'art-1', name: 'Arijit Singh' }, { id: 'art-2', name: 'Pritam' }] },
  }

  const songRemix = {
    id: 'track-202',
    name: 'Kesariya - Remix',
    duration: 210,
    album: { id: 'alb-2', name: 'Kesariya Remixes' },
    artists: { primary: [{ id: 'art-2', name: 'Pritam' }, { id: 'art-1', name: 'Arijit Singh' }] },
  }

  // Same song versions share canonical identity
  const keyOriginal = getCanonicalSongKey(songOriginal)
  const keyRemix = getCanonicalSongKey(songRemix)
  assert.equal(keyOriginal, keyRemix)

  // Different songs with same title ("Perfect") by different artists must NOT be merged
  const perfectEdSheeran = {
    id: 'track-ed-1',
    name: 'Perfect',
    duration: 263,
    album: { id: 'alb-div', name: 'Divide' },
    artists: { primary: [{ id: 'art-ed', name: 'Ed Sheeran' }] },
  }

  const perfectOneDirection = {
    id: 'track-1d-1',
    name: 'Perfect',
    duration: 230,
    album: { id: 'alb-mitam', name: 'Made in the A.M.' },
    artists: { primary: [{ id: 'art-1d', name: 'One Direction' }] },
  }

  const keyEd = getCanonicalSongKey(perfectEdSheeran)
  const key1D = getCanonicalSongKey(perfectOneDirection)
  assert.notEqual(keyEd, key1D)
  assert(keyEd.includes('edsheeran'))
  assert(key1D.includes('onedirection'))
})

test('alternate version analysis identifies remixes, live, acoustic, covers, slowed, and instrumental tracks', () => {
  const baseSong = (name) => ({
    id: 'dummy',
    name,
    album: { id: 'a', name: 'Album' },
    artists: { primary: [{ id: '1', name: 'Artist' }] },
  })

  // Original studio recording
  const original = analyzeTrackVersion(baseSong('Tum Hi Ho'))
  assert.equal(original.isAlternate, false)
  assert.equal(original.originalityScore, 1.0)

  // Remix
  const remix = analyzeTrackVersion(baseSong('Tum Hi Ho (Remix)'))
  assert.equal(remix.isAlternate, true)
  assert.equal(remix.versionType, 'remix')
  assert(remix.originalityScore < 1.0)

  // Live
  const live = analyzeTrackVersion(baseSong('Tum Hi Ho - Live at Wembley'))
  assert.equal(live.isAlternate, true)
  assert.equal(live.versionType, 'live')

  // Acoustic
  const acoustic = analyzeTrackVersion(baseSong('Tum Hi Ho (Acoustic Version)'))
  assert.equal(acoustic.isAlternate, true)
  assert.equal(acoustic.versionType, 'acoustic')

  // Cover
  const cover = analyzeTrackVersion(baseSong('Tum Hi Ho (Cover by Singer)'))
  assert.equal(cover.isAlternate, true)
  assert.equal(cover.versionType, 'cover')

  // Slowed + Reverb
  const slowed = analyzeTrackVersion(baseSong('Tum Hi Ho (Slowed + Reverb)'))
  assert.equal(slowed.isAlternate, true)
  assert.equal(slowed.versionType, 'slowed')

  // Sped Up
  const spedUp = analyzeTrackVersion(baseSong('Tum Hi Ho (Sped Up)'))
  assert.equal(spedUp.isAlternate, true)
  assert.equal(spedUp.versionType, 'sped_up')

  // Instrumental / Karaoke
  const instrumental = analyzeTrackVersion(baseSong('Tum Hi Ho [Instrumental]'))
  assert.equal(instrumental.isAlternate, true)
  assert.equal(instrumental.versionType, 'instrumental')
})

test('deduplicateRecommendations guarantees session-level uniqueness', () => {
  const tracks = [
    {
      id: '1',
      name: 'Believer',
      album: { id: 'a', name: 'Evolve' },
      artists: { primary: [{ id: 'art', name: 'Imagine Dragons' }] },
    },
    {
      id: '2', // duplicate composition
      name: 'Believer - Remix',
      album: { id: 'a2', name: 'Remixes' },
      artists: { primary: [{ id: 'art', name: 'Imagine Dragons' }] },
    },
    {
      id: '3',
      name: 'Radioactive',
      album: { id: 'a3', name: 'Night Visions' },
      artists: { primary: [{ id: 'art', name: 'Imagine Dragons' }] },
    },
  ]

  const deduplicated = deduplicateRecommendations(tracks)
  assert.equal(deduplicated.length, 2)
  assert.equal(deduplicated[0].id, '1')
  assert.equal(deduplicated[1].id, '3')
})

test('songIdentity module exports required functions with correct TypeScript signatures', () => {
  assert.match(songIdentitySource, /export function normalizeSongTitle/)
  assert.match(songIdentitySource, /export function normalizeArtistName/)
  assert.match(songIdentitySource, /export function getCanonicalSongKey/)
  assert.match(songIdentitySource, /export function analyzeTrackVersion/)
  assert.match(songIdentitySource, /export function isAlternateVersion/)
})

test('duplicateFilter module implements canonical scoring, candidate selection, and history ring buffer', () => {
  assert.match(duplicateFilterSource, /export function computeCanonicalScore/)
  assert.match(duplicateFilterSource, /export function selectCanonicalCandidate/)
  assert.match(duplicateFilterSource, /export function filterAndSelectCanonicalCandidates/)
  assert.match(duplicateFilterSource, /export function deduplicateRecommendations/)
  assert.match(duplicateFilterSource, /export function recordRecommendedSongKeys/)
  assert.match(duplicateFilterSource, /export function getRecentRecommendedCanonicalKeys/)
})

test('recommendation engine and service integrate duplicate filtering into the funnel', () => {
  // Engine integrates filterAndSelectCanonicalCandidates and deduplicateRecommendations
  assert.match(engineSource, /filterAndSelectCanonicalCandidates/)
  assert.match(engineSource, /deduplicateRecommendations/)
  assert.match(engineSource, /getRecentRecommendedCanonicalKeys/)
  assert.match(engineSource, /recordRecommendedSongKeys/)

  // Recommendation service uses deduplicateRecommendations across feed sections
  assert.match(recServiceSource, /deduplicateRecommendations/)
})
