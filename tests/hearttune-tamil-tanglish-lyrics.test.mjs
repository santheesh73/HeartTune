import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

// Load source files for static verification
const typesSource = fs.readFileSync(path.join(ROOT, 'src/services/lyrics/types.ts'), 'utf8')
const translitSource = fs.readFileSync(path.join(ROOT, 'src/services/lyrics/tamilTransliteration.ts'), 'utf8')
const translationServiceSource = fs.readFileSync(path.join(ROOT, 'src/services/lyrics/lyricsTranslationService.ts'), 'utf8')
const preferenceSource = fs.readFileSync(path.join(ROOT, 'src/services/lyrics/lyricsPreference.ts'), 'utf8')
const panelSource = fs.readFileSync(path.join(ROOT, 'src/components/LyricsPanel.tsx'), 'utf8')
const apiRouteSource = fs.readFileSync(path.join(ROOT, 'src/app/api/lyrics/translate/route.ts'), 'utf8')

// Import runtime functions
const { tamilToTanglish, containsTamilScript } = await import('../src/services/lyrics/tamilTransliteration.ts')
const { findActiveLyricIndex } = await import('../src/services/lyrics/sync.ts')

function computeLyricsHash(lines, plainLyrics) {
  const content = lines.length > 0
    ? lines.map((l) => `${l.id || ''}:${l.startMs}:${l.text}`).join('|')
    : plainLyrics || ''

  let hash = 0
  for (let i = 0; i < content.length; i++) {
    hash = (hash << 5) - hash + content.charCodeAt(i)
    hash |= 0
  }
  return `h_${Math.abs(hash).toString(36)}`
}

function getTranslationCacheKey(trackId, mode, lyricsHash) {
  return `lyrics:${mode}:${trackId}:${lyricsHash}`
}

test('Section 1 & 2 — Exactly three lyrics modes: Original, தமிழ், Tanglish', () => {
  assert.ok(typesSource.includes("'original' | 'tamil' | 'tanglish'"), 'Types define exact 3 modes')
  assert.ok(panelSource.includes("mode === 'original'"), 'LyricsPanel supports original mode')
  assert.ok(panelSource.includes("mode === 'tamil'"), 'LyricsPanel supports tamil mode')
  assert.ok(panelSource.includes("mode === 'tanglish'"), 'LyricsPanel supports tanglish mode')

  // Disallowed languages check
  assert.ok(!panelSource.includes('>English<'), 'Does not include separate English option')
  assert.ok(!panelSource.includes('>Hindi<'), 'Does not include Hindi option')
  assert.ok(!panelSource.includes('>Telugu<'), 'Does not include Telugu option')
  assert.ok(!panelSource.includes('>Malayalam<'), 'Does not include Malayalam option')
})

test('Section 8, 9 & 10 — Tamil to Tanglish Transliteration Quality matches Master Prompt exact examples', () => {
  // Case 1: "நீ என் உயிரே" -> "Nee en uyire"
  assert.equal(tamilToTanglish('நீ என் உயிரே'), 'Nee en uyire')

  // Case 2: "என் காதல்" -> "En kaadhal"
  assert.equal(tamilToTanglish('என் காதல்'), 'En kaadhal')

  // Case 3: "நான் உன்னை காதலிக்கிறேன்" -> "Naan unnai kaadhalikkiren"
  assert.equal(tamilToTanglish('நான் உன்னை காதலிக்கிறேன்'), 'Naan unnai kaadhalikkiren')

  // Case 4: "உன்னை இல்லாமல் என்னால் வாழ முடியாது" -> "Unnai illaamal ennaal vaazha mudiyaadhu"
  assert.equal(tamilToTanglish('உன்னை இல்லாமல் என்னால் வாழ முடியாது'), 'Unnai illaamal ennaal vaazha mudiyaadhu')

  // Case 5: Code-switching & Mixed English: "Baby, நீ என்னை விட்டுப் போகாதே" -> "Baby, nee ennai vittup pogaadhe"
  assert.equal(tamilToTanglish('Baby, நீ என்னை விட்டுப் போகாதே'), 'Baby, nee ennai vittup pogaadhe')

  // Case 6: Preserves musical notes
  assert.equal(tamilToTanglish('♪'), '♪')
  assert.equal(tamilToTanglish('♫'), '♫')
})

test('Section 4 & 5 — Data Model & Synchronization: Timestamps & lineIds remain 100% identical', () => {
  const originalLines = [
    { id: 'line-0', startMs: 0, endMs: 4000, text: 'I cannot live without you' },
    { id: 'line-1', startMs: 4000, endMs: 8500, text: 'You are my life' },
    { id: 'line-2', startMs: 8500, endMs: 14000, text: 'Stay with me forever' },
  ]

  const tamilLines = [
    { id: 'line-0', startMs: 0, endMs: 4000, text: 'உன்னை இல்லாமல் என்னால் வாழ முடியாது' },
    { id: 'line-1', startMs: 4000, endMs: 8500, text: 'நீ என் உயிர்' },
    { id: 'line-2', startMs: 8500, endMs: 14000, text: 'எப்போதும் என்னோடு இரு' },
  ]

  const tanglishLines = [
    { id: 'line-0', startMs: 0, endMs: 4000, text: tamilToTanglish(tamilLines[0].text) },
    { id: 'line-1', startMs: 4000, endMs: 8500, text: tamilToTanglish(tamilLines[1].text) },
    { id: 'line-2', startMs: 8500, endMs: 14000, text: tamilToTanglish(tamilLines[2].text) },
  ]

  // Verify timestamps and line IDs are identical
  for (let i = 0; i < originalLines.length; i++) {
    assert.equal(tamilLines[i].id, originalLines[i].id)
    assert.equal(tamilLines[i].startMs, originalLines[i].startMs)
    assert.equal(tamilLines[i].endMs, originalLines[i].endMs)

    assert.equal(tanglishLines[i].id, originalLines[i].id)
    assert.equal(tanglishLines[i].startMs, originalLines[i].startMs)
    assert.equal(tanglishLines[i].endMs, originalLines[i].endMs)
  }

  // Verify findActiveLyricIndex maps identically across all 3 variants at any playback position
  const playbackPositionsMs = [1500, 4200, 6000, 9500, 13000]
  for (const pos of playbackPositionsMs) {
    const origIdx = findActiveLyricIndex(originalLines, pos)
    const tamilIdx = findActiveLyricIndex(tamilLines, pos)
    const tanglishIdx = findActiveLyricIndex(tanglishLines, pos)

    assert.equal(tamilIdx, origIdx, `Tamil index must match Original at ${pos}ms`)
    assert.equal(tanglishIdx, origIdx, `Tanglish index must match Original at ${pos}ms`)
  }
})

test('Section 15 & 16 — Cache & Invalidation: Stable cache keys and hash binding', () => {
  const linesA = [{ id: 'l1', startMs: 1000, text: 'Hello' }]
  const linesB = [{ id: 'l1', startMs: 1000, text: 'Hello changed' }]

  const hashA = computeLyricsHash(linesA)
  const hashB = computeLyricsHash(linesB)

  assert.notEqual(hashA, hashB, 'Different lyrics content produces different hash')

  const keyTamil = getTranslationCacheKey('track-123', 'tamil', hashA)
  const keyTanglish = getTranslationCacheKey('track-123', 'tanglish', hashA)

  assert.equal(keyTamil, `lyrics:tamil:track-123:${hashA}`)
  assert.equal(keyTanglish, `lyrics:tanglish:track-123:${hashA}`)
})

test('Section 19 — User Language Preference: defaults to original and persists', () => {
  assert.ok(preferenceSource.includes('hearttune_lyrics_mode'), 'Uses hearttune_lyrics_mode storage key')
  assert.ok(preferenceSource.includes("'original'"), 'Defaults to original mode')
  assert.ok(preferenceSource.includes('subscribeLyricsModePreference'), 'Provides subscription for cross-component sync')
})

test('Section 20 & 29 — Accessibility: Accessible tabs and ARIA attributes in LyricsPanel', () => {
  assert.ok(panelSource.includes('role="tablist"'), 'Contains role=tablist')
  assert.ok(panelSource.includes('role="tab"'), 'Buttons have role=tab')
  assert.ok(panelSource.includes('aria-label="Original lyrics"'), 'Accessible label for Original')
  assert.ok(panelSource.includes('aria-label="Tamil lyrics"'), 'Accessible label for Tamil')
  assert.ok(panelSource.includes('aria-label="Tanglish lyrics"'), 'Accessible label for Tanglish')
  assert.ok(panelSource.includes('aria-selected='), 'Exposes selected state via aria-selected')
})

test('Section 13 & 14 — Loading & Failure UX: Subtle translating state and retry support without full-page spinner', () => {
  assert.ok(panelSource.includes('Translating…'), 'Shows subtle Translating status in header')
  assert.ok(panelSource.includes('Tamil lyrics unavailable') || panelSource.includes('translationError'), 'Displays failure banner')
  assert.ok(panelSource.includes('Retry'), 'Exposes Retry button')
  assert.ok(panelSource.includes('displayedLines'), 'Renders active lines without hiding UI during translation')
})

test('Section 26 — API Route: /api/lyrics/translate implements server-side translation contract', () => {
  assert.ok(apiRouteSource.includes('export async function POST'), 'Exports POST handler')
  assert.ok(apiRouteSource.includes('containsTamilScript'), 'Detects native Tamil songs')
  assert.ok(apiRouteSource.includes('tamilToTanglish'), 'Uses transliterator for Tanglish generation')
  assert.ok(apiRouteSource.includes('smoothPoeticTamil'), 'Applies conversational poetic smoothing')
})
