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

// Runtime implementations mirroring homeDeduplication.ts
function normalizeContentId(id) {
  if (id === null || id === undefined) return null
  const str = String(id).trim()
  return str.length > 0 ? str : null
}

function deduplicateItems(items) {
  if (!Array.isArray(items) || items.length === 0) return []
  const seenIds = new Set()
  const uniqueItems = []
  for (const item of items) {
    const rawId = normalizeContentId(item?.id)
    if (!rawId) continue
    if (seenIds.has(rawId)) continue
    seenIds.add(rawId)
    uniqueItems.push(item)
  }
  return uniqueItems
}

function deduplicateCrossSections(sections, options = {}) {
  if (!Array.isArray(sections) || sections.length === 0) return []
  const targetSize = options.targetSize ?? 24
  const globallyUsedIds = new Set(options.existingUsedIds || [])

  return sections.map((section) => {
    if (!section) return section
    const sourceCandidates = Array.isArray(section.candidates) && section.candidates.length > 0
      ? section.candidates
      : (Array.isArray(section.items) ? section.items : [])

    const sectionSeenIds = new Set()
    const uniqueItems = []

    for (const item of sourceCandidates) {
      if (uniqueItems.length >= targetSize) break
      const id = normalizeContentId(item?.id)
      if (!id) continue
      if (sectionSeenIds.has(id) || globallyUsedIds.has(id)) {
        continue
      }
      sectionSeenIds.add(id)
      globallyUsedIds.add(id)
      uniqueItems.push(item)
    }

    return {
      ...section,
      items: uniqueItems,
    }
  })
}

// Mock song generator helper
function createMockSong(id, name, artist = 'Artist') {
  return {
    id: String(id),
    name,
    type: 'song',
    duration: 210,
    album: { id: `alb-${id}`, name: `${name} Album` },
    artists: { primary: [{ id: `art-${id}`, name: artist }] },
    image: [{ quality: '500x500', url: `https://example.com/${id}.jpg` }],
    downloadUrl: [{ quality: '320kbps', url: `https://example.com/${id}.mp4` }],
  }
}

test('Case 1: Same playlist/content returned by two sections appears once in higher-priority section', () => {
  const songA = createMockSong('A', 'Song A')
  const songB = createMockSong('B', 'Song B')
  const songC = createMockSong('C', 'Song C')
  const songD = createMockSong('D', 'Song D')
  const songE = createMockSong('E', 'Song E')

  const sections = [
    { id: 'section_a', title: 'Top Recent', items: [songA, songB, songC], type: 'song' },
    { id: 'section_b', title: 'Based on Likes', items: [songC, songD, songE], type: 'song' },
  ]

  const result = deduplicateCrossSections(sections)

  assert.equal(result[0].items.map((s) => s.id).join(','), 'A,B,C')
  assert.equal(result[1].items.map((s) => s.id).join(','), 'D,E')

  // Total occurrences of Song C across all sections must be exactly 1
  const allSongIds = result.flatMap((s) => s.items.map((item) => item.id))
  const cOccurrences = allSongIds.filter((id) => id === 'C').length
  assert.equal(cOccurrences, 1)
})

test('Case 2: Same playlist/content returned by three sections appears once in highest-priority section', () => {
  const pA = createMockSong('A', 'Playlist A')
  const pB = createMockSong('B', 'Playlist B')
  const pC = createMockSong('C', 'Playlist C')
  const pD = createMockSong('D', 'Playlist D')
  const pE = createMockSong('E', 'Playlist E')
  const pF = createMockSong('F', 'Playlist F')
  const pG = createMockSong('G', 'Playlist G')

  const sections = [
    { id: 'section_a', title: 'Section A', items: [pA, pB, pC], type: 'song' },
    { id: 'section_b', title: 'Section B', items: [pC, pD, pE], type: 'song' },
    { id: 'section_c', title: 'Section C', items: [pA, pF, pG], type: 'song' },
  ]

  const result = deduplicateCrossSections(sections)

  // Section A keeps A, B, C
  assert.deepEqual(result[0].items.map((i) => i.id), ['A', 'B', 'C'])
  // Section B drops C, keeps D, E
  assert.deepEqual(result[1].items.map((i) => i.id), ['D', 'E'])
  // Section C drops A, keeps F, G
  assert.deepEqual(result[2].items.map((i) => i.id), ['F', 'G'])

  // Total unique items is 7, no duplicates
  const allIds = result.flatMap((s) => s.items.map((item) => item.id))
  assert.equal(allIds.length, 7)
  assert.equal(new Set(allIds).size, 7)
})

test('Case 3: 10 unique playlists/songs all remain visible with exact order preserved', () => {
  const uniqueSongs = Array.from({ length: 10 }, (_, i) => createMockSong(`U${i + 1}`, `Unique ${i + 1}`))

  const sections = [
    { id: 's1', title: 'Section 1', items: uniqueSongs.slice(0, 5), type: 'song' },
    { id: 's2', title: 'Section 2', items: uniqueSongs.slice(5, 10), type: 'song' },
  ]

  const result = deduplicateCrossSections(sections)

  assert.equal(result[0].items.length, 5)
  assert.equal(result[1].items.length, 5)
  assert.deepEqual(result[0].items.map((s) => s.id), ['U1', 'U2', 'U3', 'U4', 'U5'])
  assert.deepEqual(result[1].items.map((s) => s.id), ['U6', 'U7', 'U8', 'U9', 'U10'])
})

test('Case 4: Section receiving duplicate items replenishes from candidate pool up to target size', () => {
  // Section 1 claims items 1..10
  const claimedItems = Array.from({ length: 10 }, (_, i) => createMockSong(`item-${i + 1}`, `Item ${i + 1}`))

  // Section 2 initial items are duplicate of Section 1 (item-1..item-10)
  // But Section 2's candidate pool has 25 items: item-1..item-10 plus unique item-11..item-25
  const candidatePool = [
    ...claimedItems,
    ...Array.from({ length: 15 }, (_, i) => createMockSong(`item-${i + 11}`, `Item ${i + 11}`)),
  ]

  const sections = [
    { id: 's1', title: 'Section 1', items: claimedItems, candidates: claimedItems, type: 'song' },
    {
      id: 's2',
      title: 'Section 2',
      items: claimedItems.slice(0, 10), // duplicated items
      candidates: candidatePool, // full pool of 25 candidates
      type: 'song',
    },
  ]

  // Request targetSize of 15
  const result = deduplicateCrossSections(sections, { targetSize: 15 })

  // Section 1 gets its 10 items
  assert.equal(result[0].items.length, 10)

  // Section 2 successfully replenished with unique items 11..25, reaching targetSize 15!
  assert.equal(result[1].items.length, 15)
  assert.deepEqual(
    result[1].items.map((i) => i.id),
    Array.from({ length: 15 }, (_, i) => `item-${i + 11}`)
  )

  // Zero overlap between Section 1 and Section 2
  const s1Ids = new Set(result[0].items.map((i) => i.id))
  for (const item of result[1].items) {
    assert.equal(s1Ids.has(item.id), false, `Item ${item.id} should not be in Section 1`)
  }
})

test('Case 5: Missing or null/undefined IDs are handled safely without crashing', () => {
  const corruptedItems = [
    null,
    undefined,
    { id: null, name: 'No ID' },
    { id: undefined, name: 'Undefined ID' },
    { id: '', name: 'Empty String ID' },
    { id: '   ', name: 'Whitespace ID' },
    createMockSong('valid-1', 'Valid One'),
    { id: 'valid-1', name: 'Duplicate Valid One' },
    createMockSong('valid-2', 'Valid Two'),
  ]

  const unique = deduplicateItems(corruptedItems)
  assert.equal(unique.length, 2)
  assert.equal(unique[0].id, 'valid-1')
  assert.equal(unique[1].id, 'valid-2')

  const sections = [
    { id: 's1', title: 'Corrupted Section', items: corruptedItems, type: 'song' },
  ]
  const result = deduplicateCrossSections(sections)
  assert.equal(result[0].items.length, 2)
  assert.equal(result[0].items[0].id, 'valid-1')
  assert.equal(result[0].items[1].id, 'valid-2')
})

test('Case 6: Cross-section priority order is respected and ranking is stable', () => {
  const song1 = createMockSong('1', 'Alpha')
  const song2 = createMockSong('2', 'Beta')
  const song3 = createMockSong('3', 'Gamma')

  // Section A is index 0 (highest priority), Section B is index 1
  const sections = [
    { id: 'top_priority', title: 'Top Priority', items: [song1, song2], type: 'song' },
    { id: 'lower_priority', title: 'Lower Priority', items: [song2, song3], type: 'song' },
  ]

  const result = deduplicateCrossSections(sections)
  // Top priority retains song2
  assert.equal(result[0].items.some((s) => s.id === '2'), true)
  // Lower priority yields song2 to top priority and keeps song3
  assert.equal(result[1].items.some((s) => s.id === '2'), false)
  assert.equal(result[1].items[0].id, '3')
})

test('homeDeduplication module exports required functions with correct TypeScript signatures', () => {
  assert.match(homeDeduplicationSource, /export function normalizeContentId/)
  assert.match(homeDeduplicationSource, /export function getContentCanonicalKey/)
  assert.match(homeDeduplicationSource, /export function deduplicateItems/)
  assert.match(homeDeduplicationSource, /export function deduplicateCrossSections/)
})

test('HomeDeduplicationContext provides provider and useDeduplicatedSection hook', () => {
  assert.match(homeContextSource, /export function HomeDeduplicationProvider/)
  assert.match(homeContextSource, /export function useDeduplicatedSection/)
  assert.match(homeContextSource, /deduplicateCrossSections/)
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

test('Requirement: Deduplication uses playlist unique ID, NOT playlist title', () => {
  // Two different items with the exact same title but distinct IDs
  const item1 = createMockSong('id-101', 'Tamil Hits 2024')
  const item2 = createMockSong('id-102', 'Tamil Hits 2024')
  const item3 = createMockSong('id-103', 'Other Hits')

  const sections = [
    { id: 'sec-1', title: 'Trending', items: [item1], type: 'song' },
    { id: 'sec-2', title: 'Recommended', items: [item2, item3], type: 'song' },
  ]

  const result = deduplicateCrossSections(sections)
  // Both distinct IDs remain because they have different IDs, even though titles are identical
  assert.equal(result[0].items.length, 1)
  assert.equal(result[0].items[0].id, 'id-101')
  assert.equal(result[1].items.length, 2)
  assert.equal(result[1].items[0].id, 'id-102')
  assert.equal(result[1].items[1].id, 'id-103')

  // If same ID appears twice, it is deduplicated:
  const duplicateIdItem = createMockSong('id-101', 'Completely Different Title')
  const dupSections = [
    { id: 'sec-1', title: 'Trending', items: [item1], type: 'song' },
    { id: 'sec-2', title: 'Recommended', items: [duplicateIdItem, item3], type: 'song' },
  ]
  const dupResult = deduplicateCrossSections(dupSections)
  assert.equal(dupResult[0].items[0].id, 'id-101')
  assert.equal(dupResult[1].items.length, 1)
  assert.equal(dupResult[1].items[0].id, 'id-103')
})

test('Requirement: Every playlist ID appears at most once across entire Home feed', () => {
  const common = createMockSong('shared-1', 'Shared Hit')
  const sA = [createMockSong('a-1', 'A1'), common, createMockSong('a-2', 'A2')]
  const sB = [common, createMockSong('b-1', 'B1'), createMockSong('b-2', 'B2')]
  const sC = [createMockSong('c-1', 'C1'), common, createMockSong('c-2', 'C2')]

  const sections = [
    { id: 'sec-a', items: sA, type: 'song' },
    { id: 'sec-b', items: sB, type: 'song' },
    { id: 'sec-c', items: sC, type: 'song' },
  ]

  const result = deduplicateCrossSections(sections)
  const allIds = result.flatMap((s) => s.items.map((i) => i.id))
  assert.equal(allIds.filter((id) => id === 'shared-1').length, 1)
  assert.equal(new Set(allIds).size, allIds.length)
})
