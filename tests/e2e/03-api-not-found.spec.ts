import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from './harness'

test('unknown API paths get a JSON 404 and never leave the server', async ({ request }) => {
  const marker = `probe-${Date.now()}-${test.info().project.name}`
  for (const [method, path] of [['GET', `/api/${marker}`], ['POST', `/api/users/${marker}`], ['GET', '/api']]) {
    const response = await request.fetch(path, { method, headers: { Cookie: `sb-access-token=${marker}` } })
    expect(response.status(), `${method} ${path}`).toBe(404)
    expect(response.headers()['content-type']).toContain('application/json')
    expect(await response.json()).toEqual({ error: 'Not found' })
  }

  const log = process.env.E2E_OUTBOUND_LOG as string
  const sent = existsSync(log) ? readFileSync(log, 'utf8') : ''
  expect(sent).not.toContain(marker)
})

test('real API routes still answer', async ({ request }) => {
  const response = await request.get(`/api/saavn-fallback?path=${encodeURIComponent('/songs/s5001n0')}`)
  expect(response.status()).toBe(200)
  expect((await response.json()).data[0].name).toBe('Quiet Rivers')
})
