import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import './helpers/load-ts.mjs'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const recRouteSource = await read('src/app/api/recommendations/route.ts')
const searchRouteSource = await read('src/app/api/search/route.ts')
const playerContextSource = await read('src/context/PlayerContext.tsx')
const searchViewSource = await read('src/views/Search.tsx')
const likedSongsServiceSource = await read('src/services/likedSongsService.ts')

const { getAvoidedTrackIds, getUserTasteState, recordInteraction } = await import(
  '../src/lib/interaction/interactionService.ts'
)
const { cosineSimilarity, generateTrackEmbedding } = await import('../src/lib/recommendation/embeddings.ts')

const store = new Map()
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
}

const song = (id, artist) => ({
  id,
  name: `Song ${id}`,
  type: 'song',
  duration: 200,
  language: 'tamil',
  album: { id: 'a', name: 'Album' },
  artists: { primary: [{ id: artist, name: artist }] },
  image: [],
  downloadUrl: [],
})
const record = (userId, eventType, track) =>
  recordInteraction({ userId, trackId: track.id, eventType, song: track })

beforeEach(() => store.clear())

test('plays, saves and skips change what is learned, separately for each user', () => {
  const liked = song('1', 'Anirudh')
  record('u1', 'play', liked)
  record('u1', 'save', liked)
  record('u1', 'skip', song('2', 'Other'))

  const taste = getUserTasteState('u1')
  assert.deepEqual(taste.topArtists, { Anirudh: 6, Other: 0 })
  assert.ok(cosineSimilarity(taste.vector, generateTrackEmbedding(liked)) > 0.5)
  assert.equal(getUserTasteState('u2'), null)
})

test('repeat plays weigh more than the first play', () => {
  record('u1', 'play', song('1', 'Anirudh'))
  record('u1', 'play', song('1', 'Anirudh'))
  assert.equal(getUserTasteState('u1').topArtists.Anirudh, 4)
})

test('a track is avoided after two skips, unless it is usually played', () => {
  const track = song('1', 'Anirudh')
  record('u1', 'skip', track)
  assert.equal(getAvoidedTrackIds(getUserTasteState('u1')).has('1'), false)
  record('u1', 'skip', track)
  assert.equal(getAvoidedTrackIds(getUserTasteState('u1')).has('1'), true)
  for (let i = 0; i < 4; i += 1) record('u1', 'play', track)
  assert.equal(getAvoidedTrackIds(getUserTasteState('u1')).has('1'), false)
})

test('storage stays bounded and bad or missing storage never throws', () => {
  for (let i = 0; i < 350; i += 1) record('u1', 'play', song(`s${i}`, `artist ${i}`))
  const taste = getUserTasteState('u1')
  assert.equal(Object.keys(taste.playCount).length, 300)
  assert.ok(taste.playCount.s349)

  store.set('hearttune-taste:u1', '{broken')
  assert.equal(getUserTasteState('u1'), null)
  record('u1', 'play', song('1', 'Anirudh'))
  assert.equal(getUserTasteState('u1').topArtists.Anirudh, 1)
})

test('API endpoints for recommendations and search exist and handle parameters', () => {
  assert.match(recRouteSource, /searchParams\.get\('user_id'\)/)
  assert.match(recRouteSource, /getRecommendations/)
  assert.match(searchRouteSource, /searchParams\.get\('q'\)/)
  assert.match(searchRouteSource, /executeHybridSearch/)
})

test('interaction events are wired to PlayerContext, Search, and likedSongsService', () => {
  // PlayerContext emits play, complete, and skip
  assert.match(playerContextSource, /eventType:\s*'play'/)
  assert.match(playerContextSource, /eventType:\s*'complete'/)
  assert.match(playerContextSource, /eventType:\s*'skip'/)

  // Search view emits search_click
  assert.match(searchViewSource, /eventType:\s*'search_click'/)

  // likedSongsService emits save
  assert.match(likedSongsServiceSource, /eventType:\s*'save'/)
})
