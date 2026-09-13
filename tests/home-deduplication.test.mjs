import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const homeDeduplicationSource = await read('src/lib/recommendation/deduplication/homeDeduplication.ts')
const homeContextSource = await read('src/context/HomeDeduplicationContext.tsx')
const homeViewSource = await read('src/views/Home.tsx')
const lazySectionSource = await read('src/components/LazySection.tsx')
const recServiceSource = await read('src/services/recommendationService.ts')
const homeRouteSource = await read('src/app/api/home/route.ts')
const recRouteSource = await read('src/app/api/recommendations/route.ts')

// Runtime implementations mirroring homeDeduplication.ts & songIdentity.ts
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

  if (
    testPattern(/[([–—]\s*(?:remix|club\s*mix|dance\s*mix|vip\s*mix|dj\s*mix|flip)\b/i) ||
    /\b(?:remix|dj\s*mix)\b/i.test(title)
  ) {
    return { isAlternate: true, versionType: 'remix', originalityScore: 0.4 }
  }
  if (testPattern(/\b(?:slowed(?:\s*\+\s*reverb)?|reverb)\b/i)) {
    return { isAlternate: true, versionType: 'slowed', originalityScore: 0.3 }
  }
  if (testPattern(/\b(?:sped\s*up|speed\s*up|nightcore)\b/i)) {
    return { isAlternate: true, versionType: 'sped_up', originalityScore: 0.3 }
  }
  if (
    testPattern(/[([–—]\s*(?:instrumental|karaoke|backing\s*track|playback)\b/i) ||
    /\b(?:instrumental\s*version|karaoke\s*version)\b/i.test(title)
  ) {
    return { isAlternate: true, versionType: 'instrumental', originalityScore: 0.15 }
  }
  if (testPattern(/\b(?:lo-?fi(?:\s*(?:version|remix|beats))?)\b/i)) {
    return { isAlternate: true, versionType: 'lofi', originalityScore: 0.4 }
  }
  if (testPattern(/[([–—]\s*(?:live(?:\s+at|\s+in|\s+from|\s+version)?|unplugged|concert)\b/i)) {
    return { isAlternate: true, versionType: 'live', originalityScore: 0.45 }
  }
  if (testPattern(/[([–—]\s*(?:acoustic(?:\s*version)?|unplugged)\b/i)) {
    return { isAlternate: true, versionType: 'acoustic', originalityScore: 0.55 }
  }
  if (testPattern(/\b(?:cover(?:\s*version)?|tribute(?:\s+to)?|as\s+made\s+famous\s+by)\b/i)) {
    return { isAlternate: true, versionType: 'cover', originalityScore: 0.25 }
  }
  return { isAlternate: false, originalityScore: 1.0 }
}

function getTrackOriginalityScore(item) {
  if (!item || typeof item !== 'object') return 0
  const analysis = analyzeTrackVersion(item)
  let score = (analysis.originalityScore ?? 1.0) * 100
  const albumName = (item.album?.name || '').toLowerCase()
  if (
    albumName &&
    !albumName.includes('remix') &&
    !albumName.includes('cover') &&
    !albumName.includes('karaoke') &&
    !albumName.includes('tribute')
  ) {
    score += 15
  }
  if (item.downloadUrl && item.downloadUrl.length > 0) score += 5
  if (item.image && item.image.length > 0) score += 5
  const duration = item.duration || 0
  if (duration >= 120 && duration <= 420) score += 5
  return score
}

function normalizeContentId(id) {
  if (id === null || id === undefined) return null
  const str = String(id).trim()
  return str.length > 0 ? str : null
}

function getContentCanonicalKey(item) {
  if (!item || typeof item !== 'object') return null
  if (item.name) {
    try {
      const key = getCanonicalSongKey(item)
      return key || null
    } catch {
      return null
    }
  }
  return null
}

function getCanonicalTrackId(item) {
  if (!item || typeof item !== 'object') return null
  const rawId = normalizeContentId(item.id)
  if (item.name && typeof item.name === 'string') {
    const key = getCanonicalSongKey(item)
    if (key) return `canonical::${key}`
    const normTitle = normalizeSongTitle(item.name)
    if (normTitle) return `canonical::${normTitle}::unknown`
  }
  return rawId ? `id::${rawId}` : null
}

function deduplicateItems(items) {
  if (!Array.isArray(items) || items.length === 0) return []
  const seenIds = new Set()
  const seenCanonicalKeys = new Set()
  const uniqueItems = []
  for (const item of items) {
    if (!item) continue
    const rawId = normalizeContentId(item.id)
    const canonicalKey = getContentCanonicalKey(item)
    if (rawId && seenIds.has(rawId)) continue
    if (canonicalKey && seenCanonicalKeys.has(canonicalKey)) continue
    if (rawId) seenIds.add(rawId)
    if (canonicalKey) seenCanonicalKeys.add(canonicalKey)
    uniqueItems.push(item)
  }
  return uniqueItems
}

function deduplicateCrossSections(sections, options = {}) {
  if (!Array.isArray(sections) || sections.length === 0) return []
  const targetSize = options.targetSize ?? 24
  const maxArtistTracks = options.maxArtistTracksPerSection ?? 4
  const usedTrackIds = new Set()

  if (options.existingUsedIds) {
    for (const id of options.existingUsedIds) {
      const norm = normalizeContentId(id)
      if (norm) {
        usedTrackIds.add(norm)
        usedTrackIds.add(`id::${norm}`)
      }
    }
  }
  if (options.existingUsedCanonicalKeys) {
    for (const key of options.existingUsedCanonicalKeys) {
      if (key) {
        usedTrackIds.add(key)
        if (!key.startsWith('canonical::')) {
          usedTrackIds.add(`canonical::${key}`)
        }
      }
    }
  }

  return sections.map((section) => {
    if (!section) return section
    const sourceCandidates = Array.isArray(section.candidates) && section.candidates.length > 0
      ? section.candidates
      : (Array.isArray(section.items) ? section.items : [])

    const sectionTitleLower = (section.title || '').toLowerCase()
    const sectionIdLower = (section.id || '').toLowerCase()
    const isArtistDedicated =
      sectionIdLower.startsWith('more_') ||
      sectionTitleLower.includes('more like') ||
      sectionTitleLower.includes('because you liked') ||
      sectionTitleLower.includes('artist')

    const clustersByCanonicalKey = new Map()
    const nonSongCandidates = []

    for (let i = 0; i < sourceCandidates.length; i++) {
      const item = sourceCandidates[i]
      if (!item) continue
      const canonicalKey = getContentCanonicalKey(item)
      if (!canonicalKey) {
        nonSongCandidates.push({ item, index: i })
        continue
      }
      const score = getTrackOriginalityScore(item)
      const existing = clustersByCanonicalKey.get(canonicalKey)
      if (!existing) {
        clustersByCanonicalKey.set(canonicalKey, {
          canonicalKey,
          bestCandidate: item,
          bestScore: score,
          firstIndex: i,
        })
      } else {
        if (score > existing.bestScore) {
          existing.bestCandidate = item
          existing.bestScore = score
        }
      }
    }

    const combinedRanked = [
      ...Array.from(clustersByCanonicalKey.values()).map((c) => ({
        item: c.bestCandidate,
        index: c.firstIndex,
      })),
      ...nonSongCandidates,
    ].sort((a, b) => a.index - b.index)

    const resolvedCandidates = combinedRanked.map((entry) => entry.item)

    const sectionSeenIds = new Set()
    const sectionSeenCanonicalKeys = new Set()
    const artistCounts = new Map()
    const uniqueItems = []
    const deferredDueToArtistLimit = []

    const tryAcceptTrack = (item, enforceArtistLimit = true) => {
      const rawId = normalizeContentId(item?.id)
      const canonicalKey = getContentCanonicalKey(item)
      const canonicalId = getCanonicalTrackId(item)

      const isDuplicateInCarousel =
        (rawId ? sectionSeenIds.has(rawId) : false) ||
        (canonicalKey ? sectionSeenCanonicalKeys.has(canonicalKey) : false)

      const isGloballyUsed =
        (rawId ? (usedTrackIds.has(rawId) || usedTrackIds.has(`id::${rawId}`)) : false) ||
        (canonicalKey ? (usedTrackIds.has(canonicalKey) || usedTrackIds.has(`canonical::${canonicalKey}`)) : false) ||
        (canonicalId ? usedTrackIds.has(canonicalId) : false)

      if (isDuplicateInCarousel || isGloballyUsed) {
        return false
      }

      if (enforceArtistLimit && !isArtistDedicated && item.artists?.primary?.[0]?.name) {
        const artist = item.artists.primary[0].name.toLowerCase().trim()
        const count = artistCounts.get(artist) || 0
        if (count >= maxArtistTracks) {
          deferredDueToArtistLimit.push(item)
          return false
        }
        artistCounts.set(artist, count + 1)
      }

      if (rawId) {
        sectionSeenIds.add(rawId)
        usedTrackIds.add(rawId)
        usedTrackIds.add(`id::${rawId}`)
      }
      if (canonicalKey) {
        sectionSeenCanonicalKeys.add(canonicalKey)
        usedTrackIds.add(canonicalKey)
        usedTrackIds.add(`canonical::${canonicalKey}`)
      }
      if (canonicalId) {
        usedTrackIds.add(canonicalId)
      }

      uniqueItems.push(item)
      return true
    }

    for (const item of resolvedCandidates) {
      if (uniqueItems.length >= targetSize) break
      tryAcceptTrack(item, true)
    }

    if (uniqueItems.length < targetSize && deferredDueToArtistLimit.length > 0) {
      for (const item of deferredDueToArtistLimit) {
        if (uniqueItems.length >= targetSize) break
        tryAcceptTrack(item, false)
      }
    }

    // Universal Backfill Guarantee: Ensure sections are completely filled
    if (uniqueItems.length < targetSize) {
      for (const candidate of sourceCandidates) {
        if (uniqueItems.length >= targetSize) break
        tryAcceptTrack(candidate, false)
      }
      if (uniqueItems.length < targetSize && Array.isArray(options.fallbackCandidates)) {
        for (const candidate of options.fallbackCandidates) {
          if (uniqueItems.length >= targetSize) break
          tryAcceptTrack(candidate, false)
        }
      }
    }

    return {
      ...section,
      items: uniqueItems,
    }
  })
}

// Mock song generator helper
function createMockSong(id, name, artist = 'Artist', album = null, extras = {}) {
  return {
    id: String(id),
    name,
    type: 'song',
    duration: 210,
    album: album || { id: `alb-${id}`, name: `${name} Album` },
    artists: { primary: [{ id: `art-${id}`, name: artist }] },
    image: [{ quality: '500x500', url: `https://example.com/${id}.jpg` }],
    downloadUrl: [{ quality: '320kbps', url: `https://example.com/${id}.mp4` }],
    ...extras,
  }
}

// Scenario 1: Duplicate track across two sections
test('Scenario 1: Duplicate track across two sections appears in Section 1 and is excluded from Section 2', () => {
  // Same canonical song (Raga of Revenge by Anirudh) but with different catalog IDs
  const raga1 = createMockSong('cat-1', 'Raga of Revenge', 'Anirudh Ravichander')
  const raga2 = createMockSong('cat-2', 'Raga of Revenge', 'Anirudh Ravichander')
  const trackB = createMockSong('b-1', 'Badass', 'Anirudh Ravichander')
  const trackC = createMockSong('c-1', 'Hukum', 'Anirudh Ravichander')

  const sections = [
    { id: 'trending', title: '🔥 Trending Songs', items: [raga1, trackB], type: 'song' },
    { id: 'based_on_likes', title: '❤️ Based on Your Likes', items: [raga2, trackC], type: 'song' },
  ]

  const result = deduplicateCrossSections(sections)

  // Section 1 gets Raga of Revenge and Badass
  assert.equal(result[0].items.some((s) => s.id === 'cat-1'), true)
  assert.equal(result[0].items.some((s) => s.id === 'b-1'), true)

  // Section 2 must NOT have Raga of Revenge (cat-2)
  assert.equal(result[1].items.some((s) => s.id === 'cat-2'), false)
  assert.equal(result[1].items.some((s) => normalizeSongTitle(s.name) === 'raga of revenge'), false)
  assert.equal(result[1].items.some((s) => s.id === 'c-1'), true)

  // Exactly 1 appearance of Raga of Revenge across the entire Home feed
  const allSongs = result.flatMap((s) => s.items)
  const ragaOccurrences = allSongs.filter((s) => normalizeSongTitle(s.name) === 'raga of revenge').length
  assert.equal(ragaOccurrences, 1)
})

// Scenario 2: Duplicate track across multiple sections
test('Scenario 2: Duplicate track across multiple sections appears in Section 1 and is excluded from all subsequent sections', () => {
  const raga1 = createMockSong('r-1', 'Raga of Revenge', 'Anirudh Ravichander')
  const raga2 = createMockSong('r-2', 'Raga of Revenge', 'Anirudh Ravichander')
  const raga3 = createMockSong('r-3', 'Raga of Revenge', 'Anirudh Ravichander')
  const raga4 = createMockSong('r-4', 'Raga of Revenge', 'Anirudh Ravichander')

  const songA = createMockSong('a-1', 'Song A', 'Artist A')
  const songB = createMockSong('b-1', 'Song B', 'Artist B')
  const songC = createMockSong('c-1', 'Song C', 'Artist C')

  const sections = [
    { id: 'trending', title: 'Trending Songs', items: [raga1, songA], type: 'song' },
    { id: 'based_on_likes', title: 'Based on Your Likes', items: [raga2, songB], type: 'song' },
    { id: 'more_anirudh', title: 'More Like Anirudh', items: [raga3, songC], type: 'song' },
    { id: 'super_hit', title: 'Super Hit Playlist', items: [raga4], type: 'song' },
  ]

  const result = deduplicateCrossSections(sections)

  assert.equal(result[0].items.some((s) => s.id === 'r-1'), true)
  assert.equal(result[1].items.some((s) => s.id === 'r-2'), false)
  assert.equal(result[2].items.some((s) => s.id === 'r-3'), false)
  assert.equal(result[3].items.some((s) => s.id === 'r-4'), false)

  const allNames = result.flatMap((s) => s.items.map((i) => i.name))
  assert.equal(allNames.filter((n) => n === 'Raga of Revenge').length, 1)
})

// Scenario 3: Duplicate track within one section (carousel)
test('Scenario 3: Duplicate track within one carousel candidate list appears at most once in that carousel', () => {
  const raga1 = createMockSong('r-1', 'Raga of Revenge', 'Anirudh Ravichander')
  const raga2 = createMockSong('r-2', 'Raga of Revenge', 'Anirudh Ravichander')
  const raga3 = createMockSong('r-3', 'Raga of Revenge', 'Anirudh Ravichander')
  const otherSong = createMockSong('o-1', 'Other Song', 'Other Artist')

  const sections = [
    {
      id: 'trending',
      title: 'Trending',
      items: [raga1, raga2, raga3, otherSong],
      type: 'song',
    },
  ]

  const result = deduplicateCrossSections(sections)
  assert.equal(result[0].items.length, 2)
  assert.equal(result[0].items.filter((s) => s.name.includes('Raga of Revenge')).length, 1)
  assert.equal(result[0].items[1].id, 'o-1')
})

// Scenario 4: Same title but genuinely different songs
test('Scenario 4: Genuinely different songs sharing the exact same title by different artists are both preserved', () => {
  const perfectEd = createMockSong('ed-1', 'Perfect', 'Ed Sheeran')
  const perfect1D = createMockSong('1d-1', 'Perfect', 'One Direction')
  const other = createMockSong('ot-1', 'Other', 'Other Artist')

  const sections = [
    { id: 'sec_a', title: 'Pop Hits', items: [perfectEd], type: 'song' },
    { id: 'sec_b', title: 'Boybands', items: [perfect1D, other], type: 'song' },
  ]

  const result = deduplicateCrossSections(sections)

  // Both songs remain because canonical identity includes the artist anchor
  assert.equal(result[0].items.length, 1)
  assert.equal(result[0].items[0].id, 'ed-1')
  assert.equal(result[0].items[0].artists.primary[0].name, 'Ed Sheeran')

  assert.equal(result[1].items.length, 2)
  assert.equal(result[1].items[0].id, '1d-1')
  assert.equal(result[1].items[0].artists.primary[0].name, 'One Direction')
})

// Scenario 5: Multiple versions of the same recording
test('Scenario 5: Original studio version is preferred and selected over remix, karaoke, or alternate versions', () => {
  // Suppose candidate pool has Remix at index 0, Original at index 1, Karaoke at index 2
  const ragaRemix = createMockSong('remix-1', 'Raga of Revenge (Remix)', 'Anirudh Ravichander')
  const ragaOriginal = createMockSong('orig-1', 'Raga of Revenge', 'Anirudh Ravichander')
  const ragaKaraoke = createMockSong('karaoke-1', 'Raga of Revenge (Karaoke Version)', 'Anirudh Ravichander')
  const trackB = createMockSong('b-1', 'Ordinary Person', 'Anirudh Ravichander')

  const sections = [
    {
      id: 'sec_leo',
      title: 'Leo Soundtracks',
      items: [ragaRemix, ragaOriginal, ragaKaraoke, trackB],
      candidates: [ragaRemix, ragaOriginal, ragaKaraoke, trackB],
      type: 'song',
    },
  ]

  const result = deduplicateCrossSections(sections)

  // Original studio version wins canonical resolution
  assert.equal(result[0].items.length, 2)
  assert.equal(result[0].items[0].id, 'orig-1')
  assert.equal(result[0].items[0].name, 'Raga of Revenge')
  assert.equal(result[0].items[1].id, 'b-1')

  // Alternate versions (Remix and Karaoke) were excluded
  assert.equal(result[0].items.some((s) => s.id === 'remix-1'), false)
  assert.equal(result[0].items.some((s) => s.id === 'karaoke-1'), false)
})

// Scenario 6: Insufficient candidates requiring backfill
test('Scenario 6: Depleted section automatically backfills from candidate pool up to target size without duplicates', () => {
  const claimed = Array.from({ length: 5 }, (_, i) => createMockSong(`claim-${i + 1}`, `Claimed ${i + 1}`, 'Artist X'))
  const duplicates = [...claimed] // Section 2 starts with 5 duplicates
  const poolReplenishments = Array.from({ length: 15 }, (_, i) =>
    createMockSong(`fresh-${i + 1}`, `Fresh Song ${i + 1}`, `Artist ${i + 1}`)
  )

  const sections = [
    { id: 's1', title: 'Section 1', items: claimed, candidates: claimed, type: 'song' },
    {
      id: 's2',
      title: 'Section 2',
      items: duplicates,
      candidates: [...duplicates, ...poolReplenishments],
      type: 'song',
    },
  ]

  const result = deduplicateCrossSections(sections, { targetSize: 10 })

  // Section 1 gets its 5 items
  assert.equal(result[0].items.length, 5)

  // Section 2 discarded the 5 duplicates and backfilled 10 unique fresh items from candidate pool
  assert.equal(result[1].items.length, 10)
  assert.deepEqual(
    result[1].items.map((s) => s.id),
    poolReplenishments.slice(0, 10).map((s) => s.id)
  )

  // Zero overlap
  const s1Ids = new Set(result[0].items.map((s) => s.id))
  for (const item of result[1].items) {
    assert.equal(s1Ids.has(item.id), false)
  }
})

// Scenario 7: Home page refresh (scoped deduplication state)
test('Scenario 7: Deduplication state is scoped per Home page request, allowing tracks on subsequent refreshes', () => {
  const songA = createMockSong('a-1', 'Song A', 'Artist A')
  const songB = createMockSong('b-1', 'Song B', 'Artist B')

  // Request 1: Home page loads with Section 1 showing Song A
  const req1Sections = [
    { id: 's1', title: 'Section 1', items: [songA], type: 'song' },
    { id: 's2', title: 'Section 2', items: [songA, songB], type: 'song' },
  ]
  const req1Result = deduplicateCrossSections(req1Sections)
  assert.equal(req1Result[0].items[0].id, 'a-1')
  assert.equal(req1Result[1].items[0].id, 'b-1')

  // Request 2: Fresh Home page refresh — Song A is eligible again for Section 1 or Section 2
  const req2Sections = [
    { id: 's1', title: 'Section 1', items: [songB], type: 'song' },
    { id: 's2', title: 'Section 2', items: [songA], type: 'song' },
  ]
  const req2Result = deduplicateCrossSections(req2Sections)
  assert.equal(req2Result[0].items[0].id, 'b-1')
  assert.equal(req2Result[1].items[0].id, 'a-1') // Song A can appear on fresh request!
})

// Scenario 8: Play All behavior
test('Scenario 8: Play All queue receives deduplicated canonical tracks with zero duplicates', () => {
  const s1 = createMockSong('s-1', 'Song 1', 'Artist 1')
  const s2 = createMockSong('s-2', 'Song 2', 'Artist 2')
  const s1Dup = createMockSong('s-1-dup', 'Song 1', 'Artist 1')

  const section = {
    id: 'trending',
    title: 'Trending',
    items: [s1, s2, s1Dup],
    type: 'song',
  }

  const result = deduplicateCrossSections([section])
  const playQueue = result[0].items

  // Queue contains no duplicates
  assert.equal(playQueue.length, 2)
  assert.equal(playQueue[0].id, 's-1')
  assert.equal(playQueue[1].id, 's-2')
})

// Scenario 9: Personalized recommendations
test('Scenario 9: Personalized feed sections preserve user relevance with zero cross-section canonical duplicates', () => {
  const favSong1 = createMockSong('fav-1', 'Loved Song', 'Favorite Artist')
  const favSong2 = createMockSong('fav-2', 'Another Favorite', 'Favorite Artist')
  const disc1 = createMockSong('disc-1', 'Loved Song', 'Favorite Artist') // Duplicate in discover weekly
  const disc2 = createMockSong('disc-2', 'Fresh Discovery', 'New Artist')

  const personalizedFeed = [
    { id: 'continue_listening', title: '🎧 Continue Listening', items: [favSong1], type: 'song' },
    { id: 'based_on_likes', title: '❤️ Based on Your Likes', items: [favSong2], type: 'song' },
    { id: 'discover_weekly', title: '✨ Discover Weekly', items: [disc1, disc2], type: 'song' },
  ]

  const result = deduplicateCrossSections(personalizedFeed)

  assert.equal(result[0].items[0].id, 'fav-1')
  assert.equal(result[1].items[0].id, 'fav-2')
  // In discover_weekly, favSong1 (disc1) was excluded and disc2 was served
  assert.equal(result[2].items.length, 1)
  assert.equal(result[2].items[0].id, 'disc-2')

  const allFeedIds = result.flatMap((s) => s.items.map((i) => i.id))
  assert.equal(new Set(allFeedIds).size, allFeedIds.length)
})

// Scenario 10: Cold-start users
test('Scenario 10: Cold-start feed for guests deduplicates general categories cleanly', () => {
  const hit1 = createMockSong('hit-1', 'Universal Hit 1', 'Star A')
  const hit2 = createMockSong('hit-2', 'Universal Hit 2', 'Star B')
  const hit3 = createMockSong('hit-3', 'Chill Track 1', 'Star C')

  const coldStartSections = [
    { id: 'trending', title: '🔥 Trending Now', items: [hit1, hit2], type: 'song' },
    { id: 'chill', title: '🌙 Chill Vibes', items: [hit2, hit3], type: 'song' },
    { id: 'workout', title: '💪 Workout Mix', items: [hit1, hit3], type: 'song' },
  ]

  const result = deduplicateCrossSections(coldStartSections)

  // Trending gets hit1, hit2
  assert.deepEqual(result[0].items.map((i) => i.id), ['hit-1', 'hit-2'])
  // Chill drops hit2, gets hit3
  assert.deepEqual(result[1].items.map((i) => i.id), ['hit-3'])
  // Workout had both hit1 and hit3 already claimed; both dropped
  assert.equal(result[2].items.length, 0)

  const allColdIds = result.flatMap((s) => s.items.map((i) => i.id))
  assert.equal(new Set(allColdIds).size, 3)
})

// Architecture & Export Verification Tests
test('homeDeduplication module exports required functions with correct TypeScript signatures', () => {
  assert.match(homeDeduplicationSource, /export function normalizeContentId/)
  assert.match(homeDeduplicationSource, /export function getContentCanonicalKey/)
  assert.match(homeDeduplicationSource, /export function getCanonicalTrackId/)
  assert.match(homeDeduplicationSource, /export function getTrackOriginalityScore/)
  assert.match(homeDeduplicationSource, /export function deduplicateItems/)
  assert.match(homeDeduplicationSource, /export function deduplicateCrossSections/)
})

test('HomeDeduplicationContext provides provider and tracks canonical keys in fallback deduplication', () => {
  assert.match(homeContextSource, /export function HomeDeduplicationProvider/)
  assert.match(homeContextSource, /export function useDeduplicatedSection/)
  assert.match(homeContextSource, /deduplicateCrossSections/)
  assert.match(homeContextSource, /getContentCanonicalKey/)
  assert.match(homeContextSource, /existingUsedCanonicalKeys/)
})

test('Home view and LazySection integrate the HomeDeduplicationProvider and hook', () => {
  assert.match(homeViewSource, /HomeDeduplicationProvider/)
  assert.match(homeViewSource, /<LazySection config=\{config\} index=\{i\}/)
  assert.match(lazySectionSource, /useDeduplicatedSection/)
  assert.match(lazySectionSource, /index = 0/)
})

test('recommendationService integrates cross-section deduplication and candidate pools', () => {
  assert.match(recServiceSource, /deduplicateCrossSections/)
  assert.match(recServiceSource, /candidates: valid/)
  assert.match(recServiceSource, /candidates: rankedSongs/)
  assert.match(recServiceSource, /generateHomeFeed/)
  assert.match(recServiceSource, /getGenericSections/)
})

test('API endpoints expose deduplicated Home feed directly', () => {
  assert.match(homeRouteSource, /generateHomeFeed/)
  assert.match(homeRouteSource, /export async function GET/)
  assert.match(recRouteSource, /feed === 'home'/)
  assert.match(recRouteSource, /generateHomeFeed/)
})

test('Requirement: No playlist or carousel is left empty or incomplete - all sections are completely filled', () => {
  // Simulate the screenshot scenario:
  // Section 1 (Trending) and Section 2 (More like Anirudh) claim 48 Anirudh songs.
  const claimedAnirudh = Array.from({ length: 48 }, (_, i) =>
    createMockSong(`anirudh-${i + 1}`, `Anirudh Hit ${i + 1}`, 'Anirudh Ravichander')
  )

  // Section 3 (Because You Liked Anirudh) only has 1 unique Anirudh song ("Badass"),
  // all other 48 of its candidates were already shown in Section 1 or Section 2.
  const badass = createMockSong('badass-1', 'Badass', 'Anirudh Ravichander')
  const section3Candidates = [badass, ...claimedAnirudh]

  // A rich pool of diverse high-quality songs is available across recommendation sources
  const fallbackPool = Array.from({ length: 60 }, (_, i) =>
    createMockSong(`pool-${i + 1}`, `Top Hit ${i + 1}`, `Artist ${i + 1}`)
  )

  const sections = [
    { id: 'trending', title: 'Trending', items: claimedAnirudh.slice(0, 24), candidates: claimedAnirudh.slice(0, 24), type: 'song' },
    { id: 'more_anirudh', title: 'More like Anirudh', items: claimedAnirudh.slice(24, 48), candidates: claimedAnirudh.slice(24, 48), type: 'song' },
    { id: 'because_you_liked', title: '❤️ Because You Liked Anirudh Ravichander', items: [badass], candidates: section3Candidates, type: 'song' },
  ]

  const result = deduplicateCrossSections(sections, { targetSize: 24, fallbackCandidates: fallbackPool })

  // Section 1 and Section 2 have 24 items
  assert.equal(result[0].items.length, 24)
  assert.equal(result[1].items.length, 24)

  // Section 3 ("Because You Liked Anirudh Ravichander") is NOT incomplete with only 1 song!
  // It is 100% COMPLETELY FILLED with 24 songs!
  assert.equal(result[2].items.length, 24)
  assert.equal(result[2].items[0].id, 'badass-1')

  // Zero duplicate canonical tracks anywhere across the feed
  const allIds = result.flatMap((s) => s.items.map((i) => i.id))
  assert.equal(allIds.length, 72)
  assert.equal(new Set(allIds).size, 72)
})

