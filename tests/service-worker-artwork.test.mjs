import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../public/service-worker.js', import.meta.url), 'utf8')

const loadImage = async ({ mode, cached }) => {
  const handlers = {}
  const cache = { match: async () => cached, put: async (_request, response) => { cached = response } }
  const network = { ok: true, type: 'cors', headers: new Headers(), clone: () => network }
  vm.runInNewContext(source, {
    URL,
    Response,
    caches: { open: async () => cache },
    fetch: async () => network,
    self: { addEventListener: (name, handler) => { handlers[name] = handler }, location: { origin: 'https://app.test' } },
  })
  let response
  handlers.fetch({
    request: { method: 'GET', url: 'https://c.saavncdn.com/a.jpg', destination: 'image', mode },
    respondWith: (promise) => { response = promise },
  })
  return { served: await response, network, stored: () => cached }
}

test('an opaque cached image is fetched again for a CORS request and replaced', async () => {
  const opaque = { type: 'opaque' }
  const { served, network, stored } = await loadImage({ mode: 'cors', cached: opaque })
  assert.equal(served, network)
  assert.equal(stored(), network)
})

test('usable cached images are served from the cache', async () => {
  for (const [mode, type] of [['cors', 'cors'], ['no-cors', 'opaque'], ['no-cors', 'cors']]) {
    const cached = { type }
    assert.equal((await loadImage({ mode, cached })).served, cached)
  }
})
