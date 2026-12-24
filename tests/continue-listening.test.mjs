import test from 'node:test'
import assert from 'node:assert/strict'
import './helpers/load-ts.mjs'

const { deduplicateCrossSections } = await import('../src/lib/recommendation/deduplication/homeDeduplication.ts')

const song = (id, name, artist) => ({ id, name, image: [], artists: { primary: [{ id: artist, name: artist }] } })

test('Continue Listening only shows songs the user played, while other sections are filled up', () => {
  const played = song('played-1', 'Played Song', 'Artist A')
  const others = ['One', 'Two', 'Three'].map((name, i) => song(`new-${i}`, `Track ${name}`, `Artist ${name}`))
  const [history, trending] = deduplicateCrossSections(
    [
      { id: 'continue_listening', title: '🎧 Continue Listening', items: [played], type: 'song' },
      { id: 'trending', title: '🔥 Trending Songs', items: [others[0]], type: 'song' },
    ],
    { fallbackCandidates: [played, ...others] }
  )

  assert.deepEqual(history.items.map((item) => item.id), ['played-1'])
  assert.ok(trending.items.length > 1)
})
