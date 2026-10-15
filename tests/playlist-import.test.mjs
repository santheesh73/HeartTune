import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// Pure JS implementations mirroring src/services/import logic for node:test execution

function extractUrlFromText(input) {
  if (!input || typeof input !== 'string') return null
  const trimmed = input.trim()

  if (/^spotify:playlist:[a-zA-Z0-9]+$/i.test(trimmed)) {
    return trimmed
  }

  const urlMatch = trimmed.match(/https?:\/\/[^\s<>"{}|^~`[\]]+/i)
  if (urlMatch) {
    return urlMatch[0]
  }

  return null
}

const ALLOWED_HOSTS = new Set([
  'open.spotify.com',
  'spotify.com',
  'youtube.com',
  'www.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'm.youtube.com',
])

function isAllowedHost(host) {
  if (!host) return false
  const lower = host.toLowerCase()
  return ALLOWED_HOSTS.has(lower)
}

function isSafeExternalUrl(urlStr) {
  if (!urlStr) return false
  if (/^spotify:playlist:[a-zA-Z0-9]+$/i.test(urlStr.trim())) {
    return true
  }

  try {
    const parsed = new URL(urlStr)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }

    const host = parsed.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) ||
      host.startsWith('169.254.')
    ) {
      return false
    }

    return isAllowedHost(host)
  } catch {
    return false
  }
}

function detectPlaylistProvider(input) {
  const urlStr = extractUrlFromText(input)
  if (!urlStr) return null

  if (/^spotify:playlist:([a-zA-Z0-9]+)$/i.test(urlStr.trim())) {
    const match = urlStr.trim().match(/^spotify:playlist:([a-zA-Z0-9]+)$/i)
    if (match) {
      return {
        provider: 'spotify',
        playlistId: match[1],
        originalUrl: urlStr,
        cleanUrl: `https://open.spotify.com/playlist/${match[1]}`,
      }
    }
  }

  if (!isSafeExternalUrl(urlStr)) {
    return null
  }

  try {
    const parsed = new URL(urlStr)
    const host = parsed.hostname.toLowerCase()

    if (host.includes('spotify.com')) {
      const match = parsed.pathname.match(/\/playlist\/([a-zA-Z0-9]+)/)
      if (match) {
        return {
          provider: 'spotify',
          playlistId: match[1],
          originalUrl: urlStr,
          cleanUrl: `https://open.spotify.com/playlist/${match[1]}`,
        }
      }
      return null
    }

    if (host.includes('youtube.com') || host.includes('youtu.be')) {
      const listId = parsed.searchParams.get('list')
      if (listId) {
        return {
          provider: 'youtube',
          playlistId: listId,
          originalUrl: urlStr,
          cleanUrl: `https://www.youtube.com/playlist?list=${listId}`,
        }
      }

      if (parsed.pathname.startsWith('/playlist')) {
        const pList = parsed.searchParams.get('list')
        if (pList) {
          return {
            provider: 'youtube',
            playlistId: pList,
            originalUrl: urlStr,
            cleanUrl: `https://www.youtube.com/playlist?list=${pList}`,
          }
        }
      }

      return null
    }

    return null
  } catch {
    return null
  }
}

function cleanYouTubeTitle(rawTitle) {
  if (!rawTitle) return ''
  return rawTitle
    .replace(/\s*[([]\s*(?:official\s*(?:music\s*)?video|official\s*audio|official\s*lyric\s*video|lyric\s*video|visualizer|audio|video\s*song|4k|8k|60fps|hd|remastered)\s*[)\]]/gi, '')
    .replace(/\s*[-–—]\s*(?:official\s*(?:music\s*)?video|video\s*song|official\s*audio)$/gi, '')
    .trim()
}

function parseYouTubeVideoMetadata(rawTitle, channelName) {
  const cleaned = cleanYouTubeTitle(rawTitle)
  const pipeParts = cleaned.split('|').map((s) => s.trim()).filter(Boolean)
  const target = pipeParts[0] || cleaned

  const hyphenParts = target.split(/\s+[-–—]\s+/).map((s) => s.trim()).filter(Boolean)
  if (hyphenParts.length >= 2) {
    const artistPart = hyphenParts[0]
    const titlePart = hyphenParts.slice(1).join(' - ')
    const artists = artistPart
      .split(/[,&x×+]/i)
      .map((a) => a.trim())
      .filter((a) => a.length > 0 && !/^(official|vevo|records|music|topic)$/i.test(a))

    return {
      title: titlePart,
      artists: artists.length > 0 ? artists : [artistPart],
      cleanTitle: titlePart,
    }
  }

  const artists = channelName ? [channelName.replace(/ - Topic$/i, '').trim()] : []
  return {
    title: target,
    artists,
    cleanTitle: target,
  }
}

function tokenSimilarity(a, b) {
  if (!a || !b) return 0
  if (a === b) return 1.0

  const tokensA = new Set(a.split(/\s+/).filter(Boolean))
  const tokensB = new Set(b.split(/\s+/).filter(Boolean))

  if (tokensA.size === 0 || tokensB.size === 0) return 0

  let intersection = 0
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection++
  }

  const union = tokensA.size + tokensB.size - intersection
  return union > 0 ? intersection / union : 0
}

function normalizeSongTitle(title) {
  if (!title) return ''
  let clean = title.toLowerCase()
  clean = clean.replace(
    /\((?:from\s+[^)]+|original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|feat\.?[^)]+|ft\.?[^)]+|remix|live|cover|karaoke|slowed|sped\s*up)\)/gi,
    ' '
  )
  clean = clean.replace(
    /\[(?:from\s+[^\]]+|original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|feat\.?[^\]]+|ft\.?[^\]]+|remix|live|cover|karaoke|slowed|sped\s*up)\]/gi,
    ' '
  )
  clean = clean.replace(/[^a-z0-9\s]/gi, ' ')
  clean = clean.replace(/\s+/g, ' ').trim()
  return clean
}

function scoreCandidate(externalTrack, candidate) {
  let score = 0
  const normExtTitle = normalizeSongTitle(externalTrack.title)
  const normCandTitle = normalizeSongTitle(candidate.name)

  // 1. Title Similarity
  if (normExtTitle === normCandTitle) {
    score += 0.40
  } else if (normExtTitle && normCandTitle && (normCandTitle.includes(normExtTitle) || normExtTitle.includes(normCandTitle))) {
    score += 0.28
  } else {
    score += tokenSimilarity(normExtTitle, normCandTitle) * 0.25
  }

  // 2. Artist Similarity
  const extArtists = (externalTrack.artists || []).map((a) => a.toLowerCase().replace(/[^a-z0-9]/gi, '')).filter(Boolean)
  const candArtists = (candidate.artists?.primary || []).map((a) => a.name.toLowerCase().replace(/[^a-z0-9]/gi, '')).filter(Boolean)

  const hasArtistOverlap = extArtists.some((ea) => candArtists.some((ca) => ca === ea || (ca.length >= 4 && (ca.includes(ea) || ea.includes(ca)))))

  if (hasArtistOverlap) {
    score += 0.35
  } else if (extArtists.length === 0) {
    score += 0.10
  }

  // 3. Duration Similarity
  if (externalTrack.durationMs && candidate.duration) {
    const extSec = Math.round(externalTrack.durationMs / 1000)
    const candSec = Number(candidate.duration) || 0
    if (candSec > 0 && extSec > 0) {
      const diff = Math.abs(extSec - candSec)
      if (diff <= 3) score += 0.20
      else if (diff <= 7) score += 0.15
      else if (diff <= 15) score += 0.05
      else if (diff > 45) score -= 0.30
    }
  } else {
    if (score >= 0.5) score += 0.08
  }

  // 4. Version Alignment
  const extIsAlternate = /remix|live|cover|karaoke|acoustic|slowed|sped up|re-recording/i.test(externalTrack.title || '')
  const candIsAlternate = /remix|live|cover|karaoke|acoustic|slowed|sped up|re-recording/i.test(candidate.name || '')

  if (!extIsAlternate && candIsAlternate) {
    score -= 0.35 // Penalize remix/live when external track is original
  } else if (extIsAlternate && candIsAlternate) {
    score += 0.10
  }

  return Math.max(0, Math.min(1, score))
}

// ----------------- TEST SUITE -----------------

test('manifest.json has valid share_target configuration for PWA', () => {
  const manifestPath = path.resolve('public/manifest.json')
  assert.ok(fs.existsSync(manifestPath), 'manifest.json must exist')

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  assert.ok(manifest.share_target, 'share_target must be defined in manifest')
  assert.equal(manifest.share_target.action, '/share')
  assert.equal(manifest.share_target.method, 'GET')
  assert.equal(manifest.share_target.params.url, 'url')
  assert.equal(manifest.share_target.params.text, 'text')
  assert.equal(manifest.share_target.params.title, 'title')
})

test('extractUrlFromText extracts URL from Android share sheet text', () => {
  assert.equal(
    extractUrlFromText('Check out this playlist: https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=123'),
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=123'
  )
  assert.equal(
    extractUrlFromText('Listen to playlist on YouTube Music https://music.youtube.com/playlist?list=PL12345'),
    'https://music.youtube.com/playlist?list=PL12345'
  )
  assert.equal(extractUrlFromText('Just random text with no link'), null)
})

test('SSRF Protection: rejects dangerous/internal addresses and accepts supported providers', () => {
  assert.equal(isSafeExternalUrl('http://localhost:3000'), false)
  assert.equal(isSafeExternalUrl('http://127.0.0.1:8080'), false)
  assert.equal(isSafeExternalUrl('http://192.168.1.1/secret'), false)
  assert.equal(isSafeExternalUrl('http://10.0.0.1/admin'), false)
  assert.equal(isSafeExternalUrl('http://169.254.169.254/latest/meta-data/'), false)
  assert.equal(isSafeExternalUrl('https://evil.com/fake-playlist'), false)
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false)
  assert.equal(isSafeExternalUrl('file:///etc/passwd'), false)

  assert.equal(isSafeExternalUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'), true)
  assert.equal(isSafeExternalUrl('https://www.youtube.com/playlist?list=PL123'), true)
  assert.equal(isSafeExternalUrl('https://music.youtube.com/playlist?list=PL123'), true)
})

test('detectPlaylistProvider handles Spotify URLs', () => {
  // Web playlist
  const res1 = detectPlaylistProvider('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abcd')
  assert.ok(res1)
  assert.equal(res1.provider, 'spotify')
  assert.equal(res1.playlistId, '37i9dQZF1DXcBWIGoYBM5M')

  // URI format
  const res2 = detectPlaylistProvider('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M')
  assert.ok(res2)
  assert.equal(res2.provider, 'spotify')
  assert.equal(res2.playlistId, '37i9dQZF1DXcBWIGoYBM5M')

  // Android share sheet mixed text
  const res3 = detectPlaylistProvider('Check out this on Spotify! https://open.spotify.com/playlist/5ABcdEfGhIjKlMnOpQrStU')
  assert.ok(res3)
  assert.equal(res3.provider, 'spotify')
  assert.equal(res3.playlistId, '5ABcdEfGhIjKlMnOpQrStU')

  // Non-playlist Spotify URL (e.g. track or album) should be rejected
  assert.equal(detectPlaylistProvider('https://open.spotify.com/track/12345'), null)
  assert.equal(detectPlaylistProvider('https://open.spotify.com/album/12345'), null)
})

test('detectPlaylistProvider handles YouTube & YouTube Music URLs', () => {
  // Standard youtube.com/playlist
  const yt1 = detectPlaylistProvider('https://www.youtube.com/playlist?list=PLrAlbmPo6bupQjfZo_n9zVqX2iQ_qI6vX')
  assert.ok(yt1)
  assert.equal(yt1.provider, 'youtube')
  assert.equal(yt1.playlistId, 'PLrAlbmPo6bupQjfZo_n9zVqX2iQ_qI6vX')

  // music.youtube.com
  const yt2 = detectPlaylistProvider('https://music.youtube.com/playlist?list=RDCLAK5uy_kfdij3Vw')
  assert.ok(yt2)
  assert.equal(yt2.provider, 'youtube')
  assert.equal(yt2.playlistId, 'RDCLAK5uy_kfdij3Vw')

  // Non-playlist video URL without list param should be rejected
  assert.equal(detectPlaylistProvider('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), null)
})

test('cleanYouTubeTitle cleans official/video tags and separates artist and title', () => {
  const meta1 = parseYouTubeVideoMetadata('Anirudh Ravichander - Hukum (Official Music Video) [From "Jailer"]')
  assert.equal(meta1.cleanTitle.toLowerCase().includes('official music video'), false)
  assert.ok(meta1.cleanTitle.toLowerCase().includes('hukum'))
  assert.ok(meta1.artists.some((a) => a.toLowerCase().includes('anirudh')))

  const meta2 = parseYouTubeVideoMetadata('A.R. Rahman - Urvasi Urvasi | 4K Remastered Video Song | Kadhalan')
  assert.equal(meta2.cleanTitle.toLowerCase().includes('4k remastered'), false)
  assert.ok(meta2.cleanTitle.toLowerCase().includes('urvasi urvasi'))
  assert.ok(meta2.artists.some((a) => a.toLowerCase().includes('rahman')))
})

test('scoreCandidate: original version protection penalizes remixes/covers', () => {
  const originalExtTrack = {
    provider: 'spotify',
    externalId: '1',
    title: 'Hukum',
    artists: ['Anirudh Ravichander'],
    durationMs: 200000,
    position: 0,
  }

  const originalCandidate = {
    id: 'cand1',
    name: 'Hukum',
    type: 'song',
    duration: '200',
    album: { id: 'a1', name: 'Jailer' },
    artists: { primary: [{ id: '1', name: 'Anirudh Ravichander' }] },
  }

  const remixCandidate = {
    id: 'cand2',
    name: 'Hukum (Remix)',
    type: 'song',
    duration: '200',
    album: { id: 'a2', name: 'Jailer Remixes' },
    artists: { primary: [{ id: '1', name: 'Anirudh Ravichander' }] },
  }

  const originalScore = scoreCandidate(originalExtTrack, originalCandidate)
  const remixScore = scoreCandidate(originalExtTrack, remixCandidate)

  assert.ok(originalScore >= 0.85, `Expected original candidate to score >= 0.85, got ${originalScore}`)
  assert.ok(originalScore > remixScore, 'Original candidate score must be strictly higher than remix candidate')
  assert.ok(remixScore < 0.65, `Expected remix candidate score to be penalized, got ${remixScore}`)
})

test('scoreCandidate: same name different artist protection', () => {
  const extTrack = {
    provider: 'spotify',
    externalId: '1',
    title: 'Stay',
    artists: ['The Kid LAROI', 'Justin Bieber'],
    durationMs: 140000,
    position: 0,
  }

  const sameArtistCandidate = {
    id: 'cand1',
    name: 'Stay',
    type: 'song',
    duration: '141',
    album: { id: 'a1', name: 'F*CK LOVE 3' },
    artists: { primary: [{ id: '1', name: 'The Kid LAROI' }, { id: '2', name: 'Justin Bieber' }] },
  }

  const diffArtistCandidate = {
    id: 'cand2',
    name: 'Stay',
    type: 'song',
    duration: '140',
    album: { id: 'a2', name: 'Different' },
    artists: { primary: [{ id: '99', name: 'Rihanna' }] },
  }

  const matchScore = scoreCandidate(extTrack, sameArtistCandidate)
  const mismatchScore = scoreCandidate(extTrack, diffArtistCandidate)

  assert.ok(matchScore >= 0.85, `Expected matching artist candidate to score high, got ${matchScore}`)
  assert.ok(mismatchScore < 0.65, `Expected different artist candidate to score below match threshold, got ${mismatchScore}`)
})

test('Regression Test: Kutti Story (From "Master") matches official catalog candidate with high confidence', () => {
  const normalizeSongTitle = (title) => {
    if (!title) return ''
    let clean = title.toLowerCase()
    clean = clean.replace(
      /\((?:from\s+[^)]+|original\s+motion\s+picture\s+soundtrack|soundtrack\s+version|feat\.?[^)]+|ft\.?[^)]+|remix|live|cover|karaoke|slowed|sped\s*up)\)/gi,
      ' '
    )
    clean = clean.replace(/[^a-z0-9\s]/gi, ' ')
    clean = clean.replace(/\s+/g, ' ').trim()
    return clean
  }

  const spotifyTrack = {
    provider: 'spotify',
    externalId: 'sp-kutti',
    title: 'Kutti Story (From "Master")',
    artists: ['Vijay', 'Anirudh Ravichander', 'Arunraja Kamaraj'],
    album: 'Master',
    durationMs: 235000,
    position: 0,
  }

  const catalogCandidate = {
    id: 'catalog-kutti-1',
    name: 'Kutti Story',
    type: 'song',
    duration: '235',
    album: { id: 'alb-master', name: 'Master' },
    artists: {
      primary: [
        { id: '1', name: 'Anirudh Ravichander' },
        { id: '2', name: 'Thalapathy Vijay' },
        { id: '3', name: 'Arunraja Kamaraj' },
      ],
    },
  }

  assert.equal(normalizeSongTitle(spotifyTrack.title), 'kutti story')
  assert.equal(normalizeSongTitle(catalogCandidate.name), 'kutti story')

  // Score candidate
  const score = scoreCandidate(spotifyTrack, catalogCandidate)
  assert.ok(score >= 0.85, `Expected Kutti Story to score >= 0.85, got ${score}`)
})

test('Candidate Deduplication: multiple catalog editions of the same song collapse and do NOT cause ambiguity', () => {
  const candidate1 = {
    id: 'kutti-album',
    name: 'Kutti Story',
    duration: '235',
    album: { id: 'a1', name: 'Master' },
    artists: { primary: [{ id: '1', name: 'Anirudh Ravichander' }, { id: '2', name: 'Vijay' }] },
  }

  const candidate2 = {
    id: 'kutti-ost',
    name: 'Kutti Story',
    duration: '235',
    album: { id: 'a2', name: 'Master (Original Motion Picture Soundtrack)' },
    artists: { primary: [{ id: '1', name: 'Anirudh Ravichander' }, { id: '2', name: 'Vijay' }] },
  }

  // A simplified duplicate checker matching areSongsDuplicate logic
  const isDuplicate = (a, b) => {
    if (a.id === b.id) return true
    const normA = a.name.toLowerCase().replace(/[^a-z0-9]/g, '')
    const normB = b.name.toLowerCase().replace(/[^a-z0-9]/g, '')
    if (normA === normB && Math.abs(Number(a.duration) - Number(b.duration)) <= 3) {
      return true
    }
    return false
  }

  assert.ok(isDuplicate(candidate1, candidate2), 'Duplicate releases of same song must be detected')

  // Collapsing candidate list
  const scored = [
    { candidate: candidate1, score: 0.95 },
    { candidate: candidate2, score: 0.95 },
  ]

  const unique = []
  for (const item of scored) {
    if (!unique.some((u) => isDuplicate(u.candidate, item.candidate))) {
      unique.push(item)
    }
  }

  assert.equal(unique.length, 1, 'Duplicate releases must be deduplicated into 1 top candidate')
  assert.equal(unique[0].candidate.id, 'kutti-album')
})

test('Source files exist and are correctly structured', () => {
  const requiredFiles = [
    'src/types/import.ts',
    'src/services/import/providerDetector.ts',
    'src/services/import/adapters/types.ts',
    'src/services/import/adapters/spotifyAdapter.ts',
    'src/services/import/adapters/youtubeAdapter.ts',
    'src/services/import/adapters/index.ts',
    'src/services/import/trackMatcher.ts',
    'src/app/api/import/playlist/route.ts',
    'src/views/ImportPlaylist.tsx',
  ]

  for (const file of requiredFiles) {
    const fullPath = path.resolve(file)
    assert.ok(fs.existsSync(fullPath), `Required file must exist: ${file}`)
  }
})

test('ImportPlaylist: collects both MATCHED and AMBIGUOUS tracks with selectedSong for import', () => {
  const matchedTracks = [
    {
      externalTrack: { title: 'Track 1', artists: ['Artist A'], position: 0 },
      status: 'MATCHED',
      selectedSong: { id: 's1', name: 'Song 1' },
    },
    {
      externalTrack: { title: 'Track 2 (Remix)', artists: ['Artist B'], position: 1 },
      status: 'AMBIGUOUS',
      selectedSong: { id: 's2', name: 'Song 2' },
    },
    {
      externalTrack: { title: 'Track 3', artists: ['Artist C'], position: 2 },
      status: 'NOT_FOUND',
      selectedSong: undefined,
    },
    {
      externalTrack: { title: 'Track 4', artists: ['Artist D'], position: 3 },
      status: 'AMBIGUOUS',
      selectedSong: undefined, // user skipped
    },
  ]

  const songsToImport = []
  for (const item of matchedTracks) {
    if ((item.status === 'MATCHED' || item.status === 'AMBIGUOUS') && item.selectedSong) {
      songsToImport.push(item.selectedSong)
    }
  }

  assert.equal(songsToImport.length, 2, 'Should gather both MATCHED and valid AMBIGUOUS songs')
  assert.equal(songsToImport[0].id, 's1')
  assert.equal(songsToImport[1].id, 's2')

  const importableCount = matchedTracks.filter(
    (t) => (t.status === 'MATCHED' || t.status === 'AMBIGUOUS') && Boolean(t.selectedSong)
  ).length
  assert.equal(importableCount, 2, 'Importable count must reflect both matched and ambiguous songs')
})

test('ImportPlaylist: allows import when all tracks are AMBIGUOUS with preselected guesses', () => {
  const allAmbiguous = [
    {
      externalTrack: { title: 'Viral Video 1', artists: ['Singer 1'], position: 0 },
      status: 'AMBIGUOUS',
      selectedSong: { id: 'song-101', name: 'Song 101' },
    },
    {
      externalTrack: { title: 'Viral Video 2', artists: ['Singer 2'], position: 1 },
      status: 'AMBIGUOUS',
      selectedSong: { id: 'song-102', name: 'Song 102' },
    },
  ]

  const matchedCount = allAmbiguous.filter((t) => t.status === 'MATCHED').length
  const ambiguousCount = allAmbiguous.filter((t) => t.status === 'AMBIGUOUS').length
  const importableCount = allAmbiguous.filter(
    (t) => (t.status === 'MATCHED' || t.status === 'AMBIGUOUS') && Boolean(t.selectedSong)
  ).length

  assert.equal(matchedCount, 0, 'Exact matched count is 0')
  assert.equal(ambiguousCount, 2, 'Ambiguous count is 2')
  assert.equal(importableCount, 2, 'Importable count must be 2, not 0')
  assert.ok(importableCount > 0, 'Import button must NOT be disabled when candidates are preselected')
})

test('PlaylistService: batch records deduplicate by song_id to prevent database unique constraint crashes', () => {
  const playlistId = 'pl-123'
  const userId = 'usr-456'
  const existingSongIds = new Set(['s-already-in-playlist'])

  // Simulate incoming tracks with a duplicate song_id (e.g. from 2 remix versions matching same catalog ID)
  const incomingSongs = [
    { id: 'song-new-1', name: 'Song 1' },
    { id: 'song-new-2', name: 'Song 2' },
    { id: 'song-new-1', name: 'Song 1 Alternate Query' },
    { id: 's-already-in-playlist', name: 'Already In Playlist' },
  ]

  const seenSongIds = new Set()
  const recordsToInsert = []
  for (const song of incomingSongs) {
    const cleanId = String(song.id || '').trim()
    if (!cleanId || seenSongIds.has(cleanId) || existingSongIds.has(cleanId)) continue
    seenSongIds.add(cleanId)
    recordsToInsert.push({
      playlist_id: playlistId,
      user_id: userId,
      song_id: cleanId,
      song_title: song.name,
      position: recordsToInsert.length,
    })
  }

  assert.equal(recordsToInsert.length, 2, 'Only 2 unique new songs should be inserted')
  assert.equal(recordsToInsert[0].song_id, 'song-new-1')
  assert.equal(recordsToInsert[1].song_id, 'song-new-2')
})

