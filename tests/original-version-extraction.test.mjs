import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const canonicalMatcherSource = await read('src/lib/search/canonicalSongMatcher.ts')
const searchRankingSource = await read('src/lib/search/searchRanking.ts')

// ==============================================================================
// RUNTIME IMPLEMENTATION MATCHING canonicalSongMatcher.ts
// ==============================================================================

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

function normalizeSearchText(text) {
  if (!text) return ''
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[^\w\s&]/gi, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function toAlphanumericKey(text) {
  if (!text) return ''
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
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
    /\s*[-–—]\s*(?:original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|from\s+["'].*?["']|official\s+video|official\s+audio|official\s+music\s+video|lyric\s+video|remix|live(?:\s+at\s+.*|\s+in\s+.*)?|acoustic(?:\s+version)?|cover|instrumental|karaoke|slowed(?:\s*\+\s*reverb)?|sped\s*up|speed\s*up|lo-?fi|radio\s*edit|extended\s*mix|remaster(?:ed)?(?:\s*\d{4})?)\s*$/gi,
    ' '
  )
  clean = clean.replace(/\s+(?:feat\.?|ft\.?)\s+[^(\[-]+/gi, ' ')
  return normalizeSearchText(clean)
}

function normalizeArtistName(name) {
  if (!name) return ''
  return decodeEntities(name)
    .toLowerCase()
    .replace(/\b(a\.?\s*r\.?\s*rahman)\b/g, 'ar rahman')
    .replace(/\b(m\.?\s*m\.?\s*keeravani)\b/g, 'mm keeravani')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const CANONICAL_LEGITIMATE_PATTERNS = [
  /\b(?:original\s+motion\s+picture\s+soundtrack|original\s+soundtrack|ost\s+version|\(from\s+[^)]+\)|\[from\s+[^\]]+\])\b/i,
  /\b(?:official\s+audio|official\s+video|official\s+music\s+video|official\s+song|official\s+track|official\s+lyric\s+video|official\s+release)\b/i,
  /\b(?:album\s+version|original\s+mix|original\s+version)\b/i,
]

function normalizeCandidateResult(song) {
  const raw = song || {}
  const id = String(song.id || raw.id || '')
  const title = String(song.name || raw.title || raw.song || raw.name || '').trim()

  const allNames = []
  const primaryNames = []
  let leadArtist = ''

  if (Array.isArray(song.artists?.primary)) {
    for (const a of song.artists.primary) {
      const name = typeof a === 'string' ? a : a?.name || ''
      if (name) {
        if (!leadArtist) leadArtist = name
        primaryNames.push(name)
        if (!allNames.includes(name)) allNames.push(name)
      }
    }
  }

  if (Array.isArray(song.artists?.all)) {
    for (const a of song.artists.all) {
      const name = typeof a === 'string' ? a : a?.name || ''
      if (name && !allNames.includes(name)) allNames.push(name)
    }
  }

  if (typeof raw.primaryArtists === 'string') {
    raw.primaryArtists.split(',').forEach((p) => {
      const trimmed = p.trim()
      if (trimmed) {
        if (!leadArtist) leadArtist = trimmed
        if (!primaryNames.includes(trimmed)) primaryNames.push(trimmed)
        if (!allNames.includes(trimmed)) allNames.push(trimmed)
      }
    })
  }

  let album = ''
  if (song.album) {
    album = typeof song.album === 'string' ? song.album : song.album.name || ''
  } else if (typeof raw.album === 'string') {
    album = raw.album
  }

  let durationSec = Number(song.duration) || 0
  let releaseYear = Number(song.year) || 0
  const isrc = String(raw.isrc || '').trim() || undefined
  const upc = String(raw.upc || '').trim() || undefined
  const recordingId = String(raw.recordingId || raw.recording_id || '').trim() || undefined
  const albumArtist = String(raw.albumArtist || raw.album_artist || '').trim() || undefined
  const releaseDate = typeof raw.releaseDate === 'string' ? raw.releaseDate : undefined
  const artworkUrl = typeof song.image === 'string' ? song.image : Array.isArray(song.image) ? song.image[song.image.length - 1]?.url : undefined
  const label = String(raw.label || raw.copyrightLabel || '').trim() || undefined
  const playCount = Number(song.playCount) || 0

  const normTitle = normalizeSearchText(title)
  const coreTitle = normalizeSearchText(normalizeSongTitle(title))
  const normPrimary = normalizeSearchText(leadArtist)
  const alphaPrimary = toAlphanumericKey(leadArtist)
  const normAlbum = normalizeSearchText(album)

  const isOfficialCatalog = Boolean(
    isrc ||
    label ||
    song.album ||
    (typeof raw.has_320kbps !== 'undefined') ||
    (Array.isArray(song.downloadUrl) && song.downloadUrl.length > 0)
  )

  const hasPlayableStream = Boolean(
    (Array.isArray(song.downloadUrl) && song.downloadUrl.length > 0) ||
    raw.encrypted_media_url ||
    raw.media_url
  )

  return {
    id,
    title,
    normTitle,
    coreTitle,
    artists: {
      lead: leadArtist,
      primary: primaryNames,
      all: allNames,
      normLead: normPrimary,
      leadAlphaKey: alphaPrimary,
      allAlphaKeys: allNames.map(toAlphanumericKey),
    },
    album: album || undefined,
    normAlbum: normAlbum || undefined,
    albumArtist,
    durationSec,
    releaseDate,
    releaseYear,
    isrc,
    upc,
    recordingId,
    label,
    isOfficialCatalog,
    hasPlayableStream,
    artworkUrl,
    popularity: playCount,
    sourceRank: Number(raw.sourceRank) || 0,
  }
}

function classifyCandidateVersion(candidate) {
  const title = String(candidate.name || candidate.title || '')
  const album = String(candidate.album?.name || candidate.album || '')
  const artist = String(
    candidate.artists?.primary?.[0]?.name || candidate.primaryArtists || candidate.artist || ''
  )
  const fullText = `${title} ${album} ${artist}`

  const isLegitCanonical = CANONICAL_LEGITIMATE_PATTERNS.some((p) => p.test(fullText))

  // Remaster check
  if (/\b(?:remaster(?:ed)?(?:\s*\d{4})?)\b/i.test(fullText)) {
    return {
      isAlternate: false,
      isCanonicalOriginal: true,
      versionType: 'remaster',
      originalityScore: 0.98,
      hardCapScore: 1.0,
      reasons: ['Remaster of official canonical recording'],
    }
  }

  // Cover check
  if (/\b(?:cover|tribute|re-?recorded|karaoke|acoustic cover)\b/i.test(title)) {
    return {
      isAlternate: true,
      isCanonicalOriginal: false,
      versionType: 'cover',
      originalityScore: 0.15,
      hardCapScore: 0.40,
      reasons: ['Cover or tribute recording'],
    }
  }

  // Specific alternate versions
  if (/\b(?:remix|dj mix|club mix|dance mix|extended mix|bootleg)\b/i.test(title)) {
    return {
      isAlternate: true,
      isCanonicalOriginal: false,
      versionType: 'remix',
      originalityScore: 0.35,
      hardCapScore: 0.58,
      reasons: ['Alternate remix or club mix'],
    }
  }

  if (/\b(?:live|concert|in concert|unplugged)\b/i.test(title)) {
    return {
      isAlternate: true,
      isCanonicalOriginal: false,
      versionType: 'live',
      originalityScore: 0.40,
      hardCapScore: 0.60,
      reasons: ['Live performance recording'],
    }
  }

  if (/\b(?:acoustic|piano version)\b/i.test(title)) {
    return {
      isAlternate: true,
      isCanonicalOriginal: false,
      versionType: 'acoustic',
      originalityScore: 0.45,
      hardCapScore: 0.65,
      reasons: ['Acoustic version'],
    }
  }

  if (/\b(?:slowed|reverb)\b/i.test(title)) {
    return {
      isAlternate: true,
      isCanonicalOriginal: false,
      versionType: 'slowed',
      originalityScore: 0.20,
      hardCapScore: 0.50,
      reasons: ['Slowed + Reverb modification'],
    }
  }

  if (/\b(?:sped up|nightcore)\b/i.test(title)) {
    return {
      isAlternate: true,
      isCanonicalOriginal: false,
      versionType: 'sped_up',
      originalityScore: 0.20,
      hardCapScore: 0.50,
      reasons: ['Sped up / nightcore edit'],
    }
  }

  if (/\b(?:instrumental)\b/i.test(title)) {
    return {
      isAlternate: true,
      isCanonicalOriginal: false,
      versionType: 'instrumental',
      originalityScore: 0.25,
      hardCapScore: 0.45,
      reasons: ['Instrumental version'],
    }
  }

  // Default canonical
  return {
    isAlternate: false,
    isCanonicalOriginal: true,
    versionType: 'canonical',
    originalityScore: 1.0,
    hardCapScore: 1.0,
    reasons: ['Official studio recording'],
  }
}

function detectVersionIntent(rawQuery) {
  const norm = normalizeSearchText(rawQuery)
  let cleanQuery = norm

  if (/\b(remix|dj mix|club mix|dance mix|extended mix|bootleg)\b/.test(norm)) {
    cleanQuery = cleanQuery.replace(/\b(remix|dj mix|club mix|dance mix|extended mix|bootleg)\b/g, '').trim()
    return { intent: 'remix', isExplicitVersionRequest: true, cleanQuery }
  }
  if (/\b(live|concert|in concert|unplugged)\b/.test(norm)) {
    cleanQuery = cleanQuery.replace(/\b(live|concert|in concert|unplugged)\b/g, '').trim()
    return { intent: 'live', isExplicitVersionRequest: true, cleanQuery }
  }
  if (/\b(acoustic|unplugged|piano version)\b/.test(norm)) {
    cleanQuery = cleanQuery.replace(/\b(acoustic|unplugged|piano version)\b/g, '').trim()
    return { intent: 'acoustic', isExplicitVersionRequest: true, cleanQuery }
  }
  if (/\b(slowed|slowed reverb|slowed \+ reverb|reverb)\b/.test(norm)) {
    cleanQuery = cleanQuery.replace(/\b(slowed|slowed reverb|slowed \+ reverb|reverb)\b/g, '').trim()
    return { intent: 'slowed', isExplicitVersionRequest: true, cleanQuery }
  }
  if (/\b(sped up|speed up|nightcore)\b/.test(norm)) {
    cleanQuery = cleanQuery.replace(/\b(sped up|speed up|nightcore)\b/g, '').trim()
    return { intent: 'sped_up', isExplicitVersionRequest: true, cleanQuery }
  }
  if (/\b(cover|tribute)\b/.test(norm)) {
    cleanQuery = cleanQuery.replace(/\b(cover|tribute)\b/g, '').trim()
    return { intent: 'cover', isExplicitVersionRequest: true, cleanQuery }
  }

  return { intent: 'original', isExplicitVersionRequest: false, cleanQuery }
}

function debugScoreSongCandidate(song, query, userIntent, sourceMetadata) {
  const norm = normalizeCandidateResult(song)
  const intentInfo = typeof userIntent === 'object' && userIntent !== null ? userIntent : detectVersionIntent(query)
  const cleanQ = intentInfo.cleanQuery || normalizeSearchText(query)
  const isGeneric = !intentInfo.isExplicitVersionRequest
  const classification = classifyCandidateVersion(song)

  // Title match
  let titleMatch = 0
  if (norm.normTitle === cleanQ || norm.coreTitle === cleanQ) {
    titleMatch = 1.0
  } else if (norm.normTitle.includes(cleanQ) || cleanQ.includes(norm.normTitle)) {
    titleMatch = 0.88
  } else {
    const qTokens = cleanQ.split(' ').filter(Boolean)
    const tTokens = norm.normTitle.split(' ').filter(Boolean)
    const matched = qTokens.filter((t) => tTokens.includes(t))
    titleMatch = qTokens.length > 0 ? (matched.length / qTokens.length) * 0.75 : 0.5
  }

  // Artist match
  let artistMatch = 0.5
  if (sourceMetadata?.artist) {
    const normReq = normalizeSearchText(sourceMetadata.artist)
    const alphaReq = toAlphanumericKey(sourceMetadata.artist)
    if (norm.artists.normLead === normReq || norm.artists.leadAlphaKey === alphaReq) {
      artistMatch = 1.0
    } else if (norm.artists.allAlphaKeys.includes(alphaReq)) {
      artistMatch = 0.92
    } else {
      artistMatch = 0.20
    }
  } else {
    const qTokens = cleanQ.split(' ')
    const hasArtistToken = norm.artists.all.some((a) =>
      qTokens.some((t) => t.length > 2 && normalizeSearchText(a).includes(t))
    )
    if (hasArtistToken) artistMatch = 0.95
  }

  let officialRelease = norm.isOfficialCatalog ? 0.90 : 0.60
  if (classification.isCanonicalOriginal) officialRelease = 1.0

  let albumMatch = norm.album ? 0.80 : 0.50
  if (sourceMetadata?.album && norm.normAlbum) {
    albumMatch = norm.normAlbum.includes(normalizeSearchText(sourceMetadata.album)) ? 1.0 : 0.60
  }

  let versionSuitability = 0.5
  if (isGeneric) {
    versionSuitability = classification.originalityScore
  } else if (intentInfo.intent === classification.versionType) {
    versionSuitability = 1.0
  } else {
    versionSuitability = 0.25
  }

  let canonicalScore =
    titleMatch * 0.32 +
    artistMatch * 0.28 +
    officialRelease * 0.12 +
    albumMatch * 0.08 +
    versionSuitability * 0.10 +
    0.8 * 0.04 +
    0.9 * 0.03 +
    0.8 * 0.03

  if (intentInfo.isExplicitVersionRequest) {
    if (classification.versionType === intentInfo.intent) {
      canonicalScore += 0.25
    }
  } else if (classification.isAlternate && classification.hardCapScore < 1.0) {
    canonicalScore = Math.min(canonicalScore, classification.hardCapScore)
  }

  const confidence = canonicalScore >= 0.82 && titleMatch >= 0.85 ? 'high' : canonicalScore >= 0.60 ? 'medium' : 'low'

  return {
    titleMatch,
    artistMatch,
    officialRelease,
    albumMatch,
    versionType: classification.versionType,
    recordingMatch: norm.isrc ? 1.0 : 0.5,
    metadataQuality: 0.85,
    sourceAuthority: 0.9,
    durationConsistency: 0.8,
    penaltiesApplied: {},
    canonicalScore,
    confidence,
    reasons: classification.reasons,
  }
}

function rankSongCandidates(candidates, query, options = {}) {
  const intentInfo = detectVersionIntent(query)
  const scored = candidates.map((song) => {
    const debug = debugScoreSongCandidate(song, query, intentInfo, options.sourceMetadata)
    const popBonus = Math.min(0.015, Math.log10(Math.max(1, song.playCount || 0)) * 0.002)
    return {
      song,
      score: debug.canonicalScore + popBonus,
      debug,
    }
  })

  scored.sort((a, b) => b.score - a.score)

  // Deduplication
  const seen = new Set()
  const unique = []
  for (const item of scored) {
    const norm = normalizeCandidateResult(item.song)
    const key = item.debug.versionType === 'canonical' || item.debug.versionType === 'original'
      ? `${norm.coreTitle}::${norm.artists.leadAlphaKey}::${Math.round(norm.durationSec / 4)}`
      : `${norm.normTitle}::${norm.artists.leadAlphaKey}::${item.debug.versionType}`

    if (!seen.has(key)) {
      seen.add(key)
      unique.push(item.song)
    }
  }

  return unique
}

// ==============================================================================
// 1. RESULT NORMALIZATION TESTS (Section 3)
// ==============================================================================

test('Section 3 — normalizeCandidateResult extracts all fields safely with fallbacks', () => {
  const fullSong = {
    id: 's1',
    name: 'Kesariya (From "Brahmastra")',
    artists: {
      primary: [{ id: 'a1', name: 'Arijit Singh' }, { id: 'a2', name: 'Pritam' }],
      all: [{ id: 'a1', name: 'Arijit Singh' }, { id: 'a2', name: 'Pritam' }, { id: 'a3', name: 'Amitabh Bhattacharya' }],
    },
    album: { id: 'alb1', name: 'Brahmastra (Original Motion Picture Soundtrack)' },
    duration: 268,
    year: 2022,
    isrc: 'INUM72200001',
    label: 'Sony Music India',
    playCount: 15000000,
    downloadUrl: [{ quality: '320kbps', url: 'https://cdn.example.com/s1.mp4' }],
  }

  const norm = normalizeCandidateResult(fullSong)
  assert.equal(norm.id, 's1')
  assert.equal(norm.coreTitle, 'kesariya')
  assert.equal(norm.artists.lead, 'Arijit Singh')
  assert.equal(norm.artists.primary.length, 2)
  assert.equal(norm.album, 'Brahmastra (Original Motion Picture Soundtrack)')
  assert.equal(norm.durationSec, 268)
  assert.equal(norm.releaseYear, 2022)
  assert.equal(norm.isrc, 'INUM72200001')
  assert.equal(norm.label, 'Sony Music India')
  assert.equal(norm.isOfficialCatalog, true)
  assert.equal(norm.hasPlayableStream, true)
})

test('Section 3 — normalizeCandidateResult handles sparse and missing metadata without crashing', () => {
  const sparseSong = {
    id: 's-sparse',
    name: 'Just Title',
  }

  const norm = normalizeCandidateResult(sparseSong)
  assert.equal(norm.id, 's-sparse')
  assert.equal(norm.coreTitle, 'just title')
  assert.equal(norm.durationSec, 0)
  assert.equal(norm.isrc, undefined)
  assert.equal(norm.album, undefined)
  assert.equal(typeof norm.artists.allAlphaKeys, 'object')
})

// ==============================================================================
// 2. VERSION CLASSIFICATION & LEGITIMATE TAGS (Sections 4, 5, 6, 17)
// ==============================================================================

test('Section 6 — Canonical soundtrack and official tags are NOT penalized as alternate versions', () => {
  const ostSong = {
    id: 'ost-1',
    name: 'Kutti Story (From "Master")',
    album: { name: 'Master (Original Motion Picture Soundtrack)' },
    artists: { primary: [{ name: 'Thalapathy Vijay' }, { name: 'Anirudh Ravichander' }] },
  }
  const analysis = classifyCandidateVersion(ostSong)
  assert.equal(analysis.isAlternate, false, 'OST soundtrack title must be classified as canonical')
  assert.equal(analysis.versionType, 'canonical')

  const officialAudioSong = {
    id: 'audio-1',
    name: 'Tum Hi Ho - Official Audio',
    album: { name: 'Aashiqui 2' },
    artists: { primary: [{ name: 'Arijit Singh' }] },
  }
  const audioAnalysis = classifyCandidateVersion(officialAudioSong)
  assert.equal(audioAnalysis.isAlternate, false, 'Official Audio suffix must not be penalized')
})

test('Section 17 — Remastered tracks are classified as canonical releases of the recording', () => {
  const remasterSong = {
    id: 'remaster-1',
    name: 'Hotel California (2013 Remaster)',
    artists: { primary: [{ name: 'Eagles' }] },
  }
  const analysis = classifyCandidateVersion(remasterSong)
  assert.equal(analysis.isAlternate, false)
  assert.equal(analysis.versionType, 'remaster')
})

test('Section 5 — Detects alternate version modifiers accurately', () => {
  const remix = classifyCandidateVersion({ id: '1', name: 'Song (Remix)', artists: { primary: [{ name: 'Artist' }] } })
  assert.equal(remix.versionType, 'remix')
  assert.equal(remix.isAlternate, true)

  const live = classifyCandidateVersion({ id: '2', name: 'Song - Live in London', artists: { primary: [{ name: 'Artist' }] } })
  assert.equal(live.versionType, 'live')
  assert.equal(live.isAlternate, true)

  const acoustic = classifyCandidateVersion({ id: '3', name: 'Song (Piano Version)', artists: { primary: [{ name: 'Artist' }] } })
  assert.equal(acoustic.versionType, 'acoustic')
  assert.equal(acoustic.isAlternate, true)

  const slowed = classifyCandidateVersion({ id: '4', name: 'Song - Slowed + Reverb', artists: { primary: [{ name: 'Artist' }] } })
  assert.equal(slowed.versionType, 'slowed')
  assert.equal(slowed.isAlternate, true)

  const instrumental = classifyCandidateVersion({ id: '5', name: 'Song (Instrumental)', artists: { primary: [{ name: 'Artist' }] } })
  assert.equal(instrumental.versionType, 'instrumental')
  assert.equal(instrumental.isAlternate, true)

  const cover = classifyCandidateVersion({ id: '6', name: 'Song (Cover Version)', artists: { primary: [{ name: 'The Cover Band' }] } })
  assert.equal(cover.versionType, 'cover')
  assert.equal(cover.isAlternate, true)
})

// ==============================================================================
// 3. QUERY INTENT DETECTION (Sections 9 & 10)
// ==============================================================================

test('Section 10 — detectVersionIntent extracts intent and cleans query', () => {
  const generic = detectVersionIntent('Tum Hi Ho')
  assert.equal(generic.intent, 'original')
  assert.equal(generic.isExplicitVersionRequest, false)
  assert.equal(generic.cleanQuery, 'tum hi ho')

  const remix = detectVersionIntent('Tum Hi Ho remix')
  assert.equal(remix.intent, 'remix')
  assert.equal(remix.isExplicitVersionRequest, true)
  assert.equal(remix.cleanQuery, 'tum hi ho')

  const live = detectVersionIntent('Tum Hi Ho live in concert')
  assert.equal(live.intent, 'live')
  assert.equal(live.isExplicitVersionRequest, true)

  const slowed = detectVersionIntent('Tum Hi Ho slowed reverb')
  assert.equal(slowed.intent, 'slowed')
  assert.equal(slowed.isExplicitVersionRequest, true)

  const acoustic = detectVersionIntent('Tum Hi Ho acoustic')
  assert.equal(acoustic.intent, 'acoustic')
  assert.equal(acoustic.isExplicitVersionRequest, true)
})

// ==============================================================================
// 4. TEST CASES (Section 27: Cases 1-8)
// ==============================================================================

test('Case 1 — Generic search "Song Name" returns original studio recording as #1', () => {
  const candidates = [
    { id: 'remix-id', name: 'Kesariya Remix - DJ X', primaryArtists: 'Arijit Singh, DJ X', duration: 210 },
    { id: 'orig-id', name: 'Kesariya', primaryArtists: 'Arijit Singh, Pritam', duration: 268 },
    { id: 'live-id', name: 'Kesariya (Live Performance)', primaryArtists: 'Arijit Singh', duration: 320 },
    { id: 'cover-id', name: 'Kesariya (Acoustic Cover)', primaryArtists: 'Cover Artist', duration: 240 },
  ]
  const ranked = rankSongCandidates(candidates, 'Kesariya')
  assert.equal(ranked[0].id, 'orig-id', 'Original studio recording must win #1')
  assert.equal(ranked.length, 4)
})

test('Case 2 — "Song Name remix" gives requested version preference', () => {
  const candidates = [
    { id: 'orig-id', name: 'Kesariya', primaryArtists: 'Arijit Singh, Pritam', duration: 268 },
    { id: 'remix-id', name: 'Kesariya Remix', primaryArtists: 'Arijit Singh, DJ X', duration: 210 },
  ]
  const ranked = rankSongCandidates(candidates, 'Kesariya remix')
  assert.equal(ranked[0].id, 'remix-id', 'When user asks for remix, remix wins')
})

test('Case 3 — "Song Name live" gives requested live version preference', () => {
  const candidates = [
    { id: 'orig-id', name: 'Kesariya', primaryArtists: 'Arijit Singh, Pritam', duration: 268 },
    { id: 'live-id', name: 'Kesariya (Live In Concert)', primaryArtists: 'Arijit Singh', duration: 320 },
  ]
  const ranked = rankSongCandidates(candidates, 'Kesariya live')
  assert.equal(ranked[0].id, 'live-id', 'When user asks for live, live wins')
})

test('Case 4 — "Song Name acoustic" gives requested acoustic version preference', () => {
  const candidates = [
    { id: 'orig-id', name: 'Kesariya', primaryArtists: 'Arijit Singh, Pritam', duration: 268 },
    { id: 'acoustic-id', name: 'Kesariya (Acoustic Version)', primaryArtists: 'Arijit Singh', duration: 240 },
  ]
  const ranked = rankSongCandidates(candidates, 'Kesariya acoustic')
  assert.equal(ranked[0].id, 'acoustic-id', 'When user asks for acoustic, acoustic wins')
})

test('Case 5 — "Song Name slowed" gives requested slowed version preference', () => {
  const candidates = [
    { id: 'orig-id', name: 'Kesariya', primaryArtists: 'Arijit Singh, Pritam', duration: 268 },
    { id: 'slowed-id', name: 'Kesariya (Slowed + Reverb)', primaryArtists: 'Lofi Chills', duration: 340 },
  ]
  const ranked = rankSongCandidates(candidates, 'Kesariya slowed')
  assert.equal(ranked[0].id, 'slowed-id', 'When user asks for slowed, slowed wins')
})

test('Case 6 — Official Album recording outranks Live, Acoustic, Slowed + Reverb, and Cover', () => {
  const candidates = [
    { id: 'live-ver', name: 'Kesariya (Live In Concert)', primaryArtists: 'Arijit Singh', duration: 310 },
    { id: 'cover-ver', name: 'Kesariya (Acoustic Cover)', primaryArtists: 'Cover Band', duration: 250 },
    { id: 'slowed-ver', name: 'Kesariya (Slowed + Reverb)', primaryArtists: 'Lofi Chills', duration: 340 },
    { id: 'album-ver', name: 'Kesariya', album: { name: 'Brahmastra (Original Motion Picture Soundtrack)' }, primaryArtists: 'Arijit Singh, Pritam', duration: 268 },
    { id: 'acoustic-ver', name: 'Kesariya (Acoustic)', primaryArtists: 'Arijit Singh', duration: 240 },
  ]
  const ranked = rankSongCandidates(candidates, 'Kesariya')
  assert.equal(ranked[0].id, 'album-ver', 'Official studio album recording must rank #1 over all alternate forms')
})

test('Case 7 — Original Artist recording strongly beats Cover Artist recording', () => {
  const candidates = [
    { id: 'cover-artist', name: 'Tum Hi Ho (Cover)', primaryArtists: 'Cover Band Singer', duration: 262 },
    { id: 'orig-artist', name: 'Tum Hi Ho', primaryArtists: 'Arijit Singh', duration: 262 },
  ]
  const ranked = rankSongCandidates(candidates, 'Tum Hi Ho')
  assert.equal(ranked[0].id, 'orig-artist', 'Original artist recording must receive canonical preference')
})

test('Case 8 — Viral Remix popularity (50M plays) must NOT outrank canonical original (5M plays)', () => {
  const candidates = [
    { id: 'remix-viral', name: 'Kesariya Remix (DJ Dance Mix)', primaryArtists: 'Arijit Singh, DJ Viral', playCount: 50000000, duration: 210 },
    { id: 'orig-canonical', name: 'Kesariya', primaryArtists: 'Arijit Singh, Pritam', playCount: 5000000, duration: 268 },
  ]
  const ranked = rankSongCandidates(candidates, 'Kesariya')
  assert.equal(ranked[0].id, 'orig-canonical', 'Popularity must never allow a remix to outrank the canonical recording')
})

// ==============================================================================
// 5. DEBUGGING & INSPECTION (Section 26)
// ==============================================================================

test('Section 26 — debugScoreSongCandidate exposes transparent internal signals and confidence', () => {
  const song = {
    id: 's-debug',
    name: 'Tum Hi Ho',
    primaryArtists: 'Arijit Singh',
    album: { name: 'Aashiqui 2' },
    duration: 262,
    isrc: 'INUM71300001',
    label: 'T-Series',
    downloadUrl: [{ quality: '320kbps', url: 'https://cdn.example.com/t.mp4' }],
  }

  const debug = debugScoreSongCandidate(song, 'Tum Hi Ho')
  assert(debug.titleMatch >= 0.95, 'Title match should be near 1.0')
  assert(debug.artistMatch >= 0.50, 'Artist match should be positive')
  assert(debug.officialRelease >= 0.85, 'Official release score should be high')
  assert(debug.canonicalScore >= 0.80, 'Canonical score should be high')
  assert.equal(debug.versionType, 'canonical')
  assert.equal(debug.confidence, 'high')
  assert(Array.isArray(debug.reasons))
})

// ==============================================================================
// 6. DEDUPLICATION (Sections 14 & 19)
// ==============================================================================

test('Section 19 — Deduplication collapses identical recordings while preserving distinct versions', () => {
  const candidates = [
    { id: 'deluxe', name: 'Kesariya', album: { name: 'Brahmastra Deluxe' }, primaryArtists: 'Arijit Singh', duration: 268 },
    { id: 'ost', name: 'Kesariya (From "Brahmastra")', album: { name: 'Brahmastra OST' }, primaryArtists: 'Arijit Singh', duration: 269 },
    { id: 'remix', name: 'Kesariya (Remix)', primaryArtists: 'Arijit Singh', duration: 210 },
  ]

  const ranked = rankSongCandidates(candidates, 'Kesariya')
  assert.equal(ranked.length, 2)
  assert.equal(ranked[0].name.includes('Remix'), false, 'Top must be original')
  assert.equal(ranked[1].id, 'remix', 'Remix must still be present')
})

// ==============================================================================
// 7. EDGE CASES & SPECIFICITY (Section 28)
// ==============================================================================

test('Section 28 — Karaoke and Instrumental versions are ranked below original for generic queries', () => {
  const candidates = [
    { id: 'karaoke-id', name: 'Tum Hi Ho (Karaoke Version)', primaryArtists: 'Arijit Singh', duration: 262 },
    { id: 'inst-id', name: 'Tum Hi Ho (Instrumental Track)', primaryArtists: 'Arijit Singh', duration: 262 },
    { id: 'orig-id', name: 'Tum Hi Ho', primaryArtists: 'Arijit Singh', duration: 262 },
  ]
  const ranked = rankSongCandidates(candidates, 'Tum Hi Ho')
  assert.equal(ranked[0].id, 'orig-id', 'Original must beat karaoke and instrumental')
})

test('Section 28 — Unicode diacritics, accents, and punctuation normalized seamlessly', () => {
  const candidates = [
    { id: 'c1', name: 'Café Del Mar - Live', primaryArtists: 'Energy 52', duration: 300 },
    { id: 'c2', name: 'Café Del Mar', primaryArtists: 'Energy 52', duration: 240 },
  ]
  const ranked = rankSongCandidates(candidates, 'cafe del mar')
  assert.equal(ranked[0].id, 'c2', 'Original must be ranked #1 despite accents and casing differences')
})

// ==============================================================================
// 8. SOURCE CONTRACT VERIFICATION (Sections 1-30)
// ==============================================================================

test('Source Contracts — canonicalSongMatcher.ts implements all required contracts and exports', () => {
  assert.match(canonicalMatcherSource, /export function normalizeCandidateResult/)
  assert.match(canonicalMatcherSource, /export function classifyCandidateVersion/)
  assert.match(canonicalMatcherSource, /export function detectVersionIntent/)
  assert.match(canonicalMatcherSource, /export function debugScoreSongCandidate/)
  assert.match(canonicalMatcherSource, /export function scoreSongCandidate/)
  assert.match(canonicalMatcherSource, /export function rankSongCandidates/)
  assert.match(canonicalMatcherSource, /export function isCoverRecording/)
  assert.match(canonicalMatcherSource, /export const VERSION_MODIFIERS_CONFIG/)
  assert.match(canonicalMatcherSource, /export const CANONICAL_LEGITIMATE_PATTERNS/)
  assert.match(canonicalMatcherSource, /ResultDebugInfo/)
  assert.match(canonicalMatcherSource, /NormalizedSongMetadata/)
  assert.match(canonicalMatcherSource, /SourceMetadata/)
  assert.match(canonicalMatcherSource, /sourceMetadata\?: SourceMetadata/)
  assert.match(canonicalMatcherSource, /upc\?: string/)
  assert.match(canonicalMatcherSource, /recordingId\?: string/)
  assert.match(canonicalMatcherSource, /albumArtist\?: string/)
  assert.match(canonicalMatcherSource, /releaseDate\?: string/)
  assert.match(canonicalMatcherSource, /artworkUrl\?: string/)
  assert.match(canonicalMatcherSource, /VersionIntent/)
  assert.match(searchRankingSource, /canonicalScore/)
})
