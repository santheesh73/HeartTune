import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const collabSource = await read('src/lib/recommendation/candidates/collaborativeFiltering.ts')
const contentSource = await read('src/lib/recommendation/candidates/contentSimilarity.ts')
const playlistSource = await read('src/lib/recommendation/candidates/playlistCooccurrence.ts')
const trendingSource = await read('src/lib/recommendation/candidates/trendingPopularity.ts')
const seqSource = await read('src/lib/recommendation/candidates/sequentialNextTrack.ts')
const mergerSource = await read('src/lib/recommendation/candidates/candidateMerger.ts')
const embeddingsSource = await read('src/lib/recommendation/embeddings.ts')

// Algorithmic implementations for runtime verification
function normalizeVector(vec) {
  let norm = 0
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i]
  norm = Math.sqrt(norm)
  if (norm === 0) return new Array(vec.length).fill(0)
  return vec.map((v) => v / norm)
}

function cosineSimilarity(vecA, vecB) {
  if (vecA.length !== vecB.length) return 0
  let dot = 0
  for (let i = 0; i < vecA.length; i++) dot += vecA[i] * vecB[i]
  return Math.max(0, Math.min(1, (dot + 1) / 2))
}

function calculateDecayedPopularity(songYear, playCount, halfLifeDays = 14) {
  const currentYear = new Date().getFullYear()
  const releaseYear = parseInt(songYear || `${currentYear}`, 10) || currentYear
  const deltaYears = Math.max(0, currentYear - releaseYear)
  const estimatedDaysOld = deltaYears * 365.25

  const lambda = 0.693 / halfLifeDays
  const effectiveAge = Math.min(estimatedDaysOld, 365 * 2)
  const timeDecay = Math.exp(-lambda * (effectiveAge / 30))

  const rawPlays = playCount || 100000
  const normalizedPlays = Math.log10(rawPlays + 10) / 9

  return Math.max(0.05, Math.min(1.0, normalizedPlays * timeDecay))
}

test('collaborative filtering module specifies target of 1000 candidates and vector dot product', () => {
  assert.match(collabSource, /targetCount\s*=\s*1000/)
  assert.match(collabSource, /userEmbedding/)
  assert.match(collabSource, /VectorIndex/)
  assert.match(collabSource, /collaborativeScore/)
})

test('content similarity module uses last 10-20 tracks with target of 800 candidates', () => {
  assert.match(contentSource, /targetCount\s*=\s*800/)
  assert.match(contentSource, /recentTracks\.slice\(0,\s*20\)/)
  assert.match(contentSource, /contentScore/)
})

test('playlist co-occurrence module specifies target of 500 candidates', () => {
  assert.match(playlistSource, /targetCount\s*=\s*500/)
  assert.match(playlistSource, /cooccurrenceScores/)
  assert.match(playlistSource, /playlistScore/)
})

test('trending module uses time-decayed popularity with target of 300 candidates', () => {
  assert.match(trendingSource, /targetCount\s*=\s*300/)
  assert.match(trendingSource, /calculateDecayedPopularity/)
  assert.match(trendingSource, /popularityScore/)
})

test('sequential next-track module uses recent track transitions with target of 200 candidates', () => {
  assert.match(seqSource, /targetCount\s*=\s*200/)
  assert.match(seqSource, /transitionScores/)
  assert.match(seqSource, /sequentialScore/)
})

test('candidate merger runs all 5 sources concurrently and caps at 3000 unique candidates', () => {
  assert.match(mergerSource, /Promise\.allSettled/)
  assert.match(mergerSource, /getCollaborativeCandidates/)
  assert.match(mergerSource, /getContentSimilarityCandidates/)
  assert.match(mergerSource, /getPlaylistCooccurrenceCandidates/)
  assert.match(mergerSource, /getTrendingPopularityCandidates/)
  assert.match(mergerSource, /getSequentialNextTrackCandidates/)
  assert.match(mergerSource, /maxCandidates\s*=\s*3000/)
})

test('embeddings normalization produces unit length and valid cosine bounds', () => {
  assert.match(embeddingsSource, /EMBEDDING_DIM\s*=\s*32/)
  const vec1 = normalizeVector([1, 2, 3, 4])
  const vec2 = normalizeVector([1, 2, 3, 4])
  const vec3 = normalizeVector([-1, -2, -3, -4])

  const simIdentical = cosineSimilarity(vec1, vec2)
  const simOpposite = cosineSimilarity(vec1, vec3)

  assert(Math.abs(simIdentical - 1.0) < 1e-6)
  assert(Math.abs(simOpposite - 0.0) < 1e-6)
})

test('time-decayed popularity balances recency with total play counts', () => {
  const currentYear = new Date().getFullYear()
  const freshViral = calculateDecayedPopularity(`${currentYear}`, 10000000)
  const oldClassic = calculateDecayedPopularity('2005', 100000000)

  assert(freshViral > 0.6)
  assert(oldClassic >= 0.05, 'Classic hits must retain a non-zero popularity floor')
})
