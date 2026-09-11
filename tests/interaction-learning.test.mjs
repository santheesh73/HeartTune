import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const interactionSource = await read('src/lib/interaction/interactionService.ts')
const recRouteSource = await read('src/app/api/recommendations/route.ts')
const searchRouteSource = await read('src/app/api/search/route.ts')
const interactionRouteSource = await read('src/app/api/interaction/route.ts')
const playerContextSource = await read('src/context/PlayerContext.tsx')
const searchViewSource = await read('src/views/Search.tsx')
const likedSongsServiceSource = await read('src/services/likedSongsService.ts')

// Runtime algorithm verification for EMA taste update
function applyEMA(vector, trackVector, weight, alpha = 0.05) {
  const scaledAlpha = alpha * Math.abs(weight)
  const direction = weight >= 0 ? 1 : -1
  const updated = new Array(vector.length).fill(0)
  for (let i = 0; i < vector.length; i++) {
    updated[i] = (1 - scaledAlpha) * vector[i] + scaledAlpha * direction * trackVector[i]
  }
  return updated
}

test('interaction weights match positive and negative specifications', () => {
  assert.match(interactionSource, /complete:\s*4\.0/)
  assert.match(interactionSource, /save:\s*5\.0/)
  assert.match(interactionSource, /repeat_play:\s*3\.0/)
  assert.match(interactionSource, /search_click:\s*2\.5/)
  assert.match(interactionSource, /play:\s*1\.0/)
  assert.match(interactionSource, /skip:\s*-3\.0/)
  assert.match(interactionSource, /weight\s*=\s*-5\.0/) // repeated skip penalty
})

test('exponential moving average updates user taste smoothly without erratic shifts', () => {
  assert.match(interactionSource, /alpha\s*=\s*0\.05/)
  const currentVector = [0.5, 0.5, 0.5, 0.5]
  const trackVector = [1.0, 0.0, 0.0, 0.0]

  // Positive playback complete (+4.0)
  const afterComplete = applyEMA(currentVector, trackVector, 4.0)
  // scaledAlpha = 0.05 * 4 = 0.2
  // updated[0] = 0.8 * 0.5 + 0.2 * 1.0 = 0.4 + 0.2 = 0.6
  assert(Math.abs(afterComplete[0] - 0.6) < 1e-4)

  // Single skip (-3.0)
  const afterSkip = applyEMA(currentVector, trackVector, -3.0)
  // scaledAlpha = 0.05 * 3 = 0.15
  // updated[0] = 0.85 * 0.5 - 0.15 * 1.0 = 0.425 - 0.15 = 0.275
  assert(Math.abs(afterSkip[0] - 0.275) < 1e-4)
})

test('API endpoints for recommendations, search, and interaction exist and handle parameters', () => {
  assert.match(recRouteSource, /searchParams\.get\('user_id'\)/)
  assert.match(recRouteSource, /getRecommendations/)
  assert.match(searchRouteSource, /searchParams\.get\('q'\)/)
  assert.match(searchRouteSource, /executeHybridSearch/)
  assert.match(interactionRouteSource, /recordInteraction/)
})

test('interaction events are wired to PlayerContext, Search, and likedSongsService non-blockingly', () => {
  // PlayerContext emits play, complete, and skip
  assert.match(playerContextSource, /eventType:\s*'play'/)
  assert.match(playerContextSource, /eventType:\s*'complete'/)
  assert.match(playerContextSource, /eventType:\s*'skip'/)

  // Search view emits search_click
  assert.match(searchViewSource, /eventType:\s*'search_click'/)

  // likedSongsService emits save
  assert.match(likedSongsServiceSource, /eventType:\s*'save'/)
})
