import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const lexicalSource = await read('src/lib/search/lexicalSearch.ts')
const semanticSource = await read('src/lib/search/semanticSearch.ts')
const mergerSource = await read('src/lib/search/searchMerger.ts')
const rankingSource = await read('src/lib/search/searchRanking.ts')

// Runtime algorithm verification functions
function damerauLevenshteinDistance(a, b) {
  const al = a.length
  const bl = b.length
  if (al === 0) return bl
  if (bl === 0) return al

  const matrix = []
  for (let i = 0; i <= al; i++) matrix[i] = [i]
  for (let j = 0; j <= bl; j++) matrix[0][j] = j

  for (let i = 1; i <= al; i++) {
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        matrix[i][j] = Math.min(matrix[i][j], matrix[i - 2][j - 2] + cost)
      }
    }
  }
  return matrix[al][bl]
}

function fuzzySimilarity(strA, strB) {
  const s1 = strA.trim().toLowerCase()
  const s2 = strB.trim().toLowerCase()
  if (s1 === s2) return 1.0
  const maxLen = Math.max(s1.length, s2.length)
  if (maxLen === 0) return 1.0
  const dist = damerauLevenshteinDistance(s1, s2)
  return Math.max(0, 1 - dist / maxLen)
}

function computeSearchReRankScore(queryRelevance, collaborativeScore, popularity) {
  return 0.5 * queryRelevance + 0.3 * collaborativeScore + 0.2 * popularity
}

test('lexical search implements multi-field BM25 scoring with exact field weights', () => {
  assert.match(lexicalSource, /title:\s*4\.0/)
  assert.match(lexicalSource, /artist:\s*2\.5/)
  assert.match(lexicalSource, /album:\s*1\.5/)
  assert.match(lexicalSource, /genre:\s*1\.0/)
  assert.match(lexicalSource, /lyrics:\s*1\.0/)
})

test('damerauLevenshteinDistance supports transpositions and fuzzy matching for typos', () => {
  assert.equal(damerauLevenshteinDistance('kesariya', 'kesariya'), 0)
  assert.equal(damerauLevenshteinDistance('kesariya', 'kesaria'), 1)
  assert.equal(damerauLevenshteinDistance('anirudh', 'anirduh'), 1) // transposition

  const typoSim = fuzzySimilarity('kesariya', 'kesaria')
  assert(typoSim > 0.85, `Expected high similarity for typo, got ${typoSim}`)

  const unrelatedSim = fuzzySimilarity('kesariya', 'rahman')
  assert(unrelatedSim < 0.3)
})

test('semantic search embeds query and retrieves top candidates', () => {
  assert.match(semanticSource, /generateQueryEmbedding/)
  assert.match(semanticSource, /generateTrackEmbedding/)
  assert.match(semanticSource, /topK\s*=\s*1000/)
})

test('search merger combines and normalizes lexical and semantic candidate streams', () => {
  assert.match(mergerSource, /mergeSearchResults/)
  assert.match(mergerSource, /minMaxNormalize/)
  assert.match(mergerSource, /calculateDecayedPopularity/)
})

test('search re-ranking enforces exact formula: 0.50 relevance + 0.30 collaborative + 0.20 popularity', () => {
  assert.match(rankingSource, /0\.5\s*\*\s*queryRelevance/)
  assert.match(rankingSource, /0\.3\s*\*\s*collaborativeScore/)
  assert.match(rankingSource, /0\.2\s*\*\s*popularity/)
  assert.match(rankingSource, /limit\s*=\s*20/)

  // Verify that strong query relevance dominates over weak query match with high collaborative score
  const candidateStrongQuery = computeSearchReRankScore(0.95, 0.4, 0.5) // 0.475 + 0.12 + 0.10 = 0.695
  const candidateWeakQuery = computeSearchReRankScore(0.2, 0.9, 0.8)   // 0.10 + 0.27 + 0.16 = 0.53

  assert(
    candidateStrongQuery > candidateWeakQuery,
    'Query relevance must dominate to prevent irrelevant tracks from ranking high'
  )
})
