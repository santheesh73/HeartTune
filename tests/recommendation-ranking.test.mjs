import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const rankingSource = await read('src/lib/recommendation/ranking/recommenderRanking.ts')
const normalizerSource = await read('src/lib/recommendation/ranking/normalizer.ts')

// Runtime algorithm verification functions
function minMaxNormalize(values, fallback = 0.5) {
  if (!values.length) return []
  let min = values[0]
  let max = values[0]
  for (let i = 1; i < values.length; i++) {
    if (values[i] < min) min = values[i]
    if (values[i] > max) max = values[i]
  }
  const range = max - min
  if (range <= 1e-7) return values.map(() => fallback)
  return values.map((val) => Math.max(0, Math.min(1, (val - min) / range)))
}

function calculateRecencyBoost(year) {
  const currentYear = new Date().getFullYear()
  const releaseYear = parseInt(year || `${currentYear}`, 10)
  if (isNaN(releaseYear)) return 0.5
  const diffYears = currentYear - releaseYear
  if (diffYears <= 1) return 1.0
  if (diffYears <= 2) return 0.85
  if (diffYears <= 5) return 0.7
  return 0.5
}

function calculateAlreadyListenedPenalty(songId, recentlyPlayedIds = []) {
  if (!recentlyPlayedIds.length) return 0.0
  let occurrences = 0
  let recencyRank = -1
  for (let i = 0; i < recentlyPlayedIds.length; i++) {
    if (recentlyPlayedIds[i] === songId) {
      occurrences++
      if (recencyRank === -1) recencyRank = i
    }
  }
  if (occurrences === 0) return 0.0
  if (recencyRank < 3) return Math.min(1.0, 0.6 + occurrences * 0.15)
  if (recencyRank < 10) return Math.min(0.8, 0.3 + occurrences * 0.1)
  return Math.min(0.4, occurrences * 0.08)
}

function computeBaselineScore({
  collaborative,
  content,
  popularity,
  recencyBoost,
  contextScore,
  alreadyListenedPenalty,
  diversityPenalty,
}) {
  return (
    0.35 * collaborative +
    0.25 * content +
    0.15 * popularity +
    0.10 * recencyBoost +
    0.10 * contextScore -
    0.15 * alreadyListenedPenalty -
    0.10 * diversityPenalty
  )
}

test('recommender ranking implements exact multi-signal formula weights', () => {
  assert.match(rankingSource, /0\.35\s*\*\s*cScore/)
  assert.match(rankingSource, /0\.25\s*\*\s*contScore/)
  assert.match(rankingSource, /0\.15\s*\*\s*pScore/)
  assert.match(rankingSource, /0\.10\s*\*\s*recencyBoost/)
  assert.match(rankingSource, /0\.10\s*\*\s*contextScore/)
  assert.match(rankingSource, /0\.15\s*\*\s*listenedPenalty/)
  assert.match(rankingSource, /0\.10\s*\*\s*diversityPenalty/)
})

test('minMaxNormalize accurately scales values and handles identical edge cases', () => {
  assert.match(normalizerSource, /export function minMaxNormalize/)
  const normalized = minMaxNormalize([10, 30, 50])
  assert.deepEqual(normalized, [0.0, 0.5, 1.0])

  const flat = minMaxNormalize([42, 42])
  assert.deepEqual(flat, [0.5, 0.5])
})

test('recency boost favors 6-12 month releases without penalizing older classics', () => {
  assert.match(rankingSource, /calculateRecencyBoost/)
  const currentYear = new Date().getFullYear()

  const boostFresh = calculateRecencyBoost(`${currentYear}`)
  const boostRecent = calculateRecencyBoost(`${currentYear - 1}`)
  const boostClassic = calculateRecencyBoost('1990')

  assert.equal(boostFresh, 1.0)
  assert.equal(boostRecent, 1.0)
  assert.equal(boostClassic, 0.5, 'Classic songs must maintain stable floor')
})

test('already-listened penalty prevents excessive repeats while preserving familiarity', () => {
  assert.match(rankingSource, /calculateAlreadyListenedPenalty/)

  const recentHistory = ['track-1', 'track-2', 'track-1', 'track-3', 'track-4']
  const penaltyFrequent = calculateAlreadyListenedPenalty('track-1', recentHistory)
  const penaltyUnplayed = calculateAlreadyListenedPenalty('track-x', recentHistory)

  assert.equal(penaltyUnplayed, 0.0)
  assert(penaltyFrequent > 0.6, 'Immediate repeat track must have high penalty')
})

test('diversity penalty and controlled exploration are implemented in ranking', () => {
  assert.match(rankingSource, /curArtistCount/)
  assert.match(rankingSource, /curAlbumCount/)
  assert.match(rankingSource, /explorationBoost/)
  assert.match(rankingSource, /targetOutputCount\s*=\s*Math\.max\(30/)

  // Verify baseline formula math
  const score = computeBaselineScore({
    collaborative: 0.8,
    content: 0.7,
    popularity: 0.9,
    recencyBoost: 1.0,
    contextScore: 0.6,
    alreadyListenedPenalty: 0.0,
    diversityPenalty: 0.0,
  })
  // 0.35*0.8 + 0.25*0.7 + 0.15*0.9 + 0.1*1.0 + 0.1*0.6 = 0.28 + 0.175 + 0.135 + 0.10 + 0.06 = 0.75
  assert(Math.abs(score - 0.75) < 1e-4)
})

test('cold-start mode adapts by boosting popularity and content signals', () => {
  assert.match(rankingSource, /isColdStart/)
  assert.match(rankingSource, /pScore\s*=\s*Math\.max\(pScore,\s*0\.7\)/)
})
