import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createFakeUpstash } from './helpers/load-ts.mjs'

process.env.NODE_ENV = 'production'
process.env.UPSTASH_REDIS_REST_URL = 'https://redis.test'
process.env.UPSTASH_REDIS_REST_TOKEN = 'token'
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'key'

let redis
let supabaseCalls
const users = new Map() // access token -> user, as Supabase Auth would verify it

globalThis.fetch = async (input, init) => {
  const url = String(input?.url || input)
  if (url.startsWith('https://redis.test')) return Response.json(redis.handle(init.body))
  if (url.includes('/auth/v1/token')) {
    supabaseCalls += 1
    return Response.json({ ...session(refreshedToken), refresh_token: 'rotated', user: users.get(refreshedToken) })
  }
  if (url.includes('/auth/v1/user')) {
    supabaseCalls += 1
    const token = new Headers(init.headers).get('authorization')?.replace('Bearer ', '')
    const user = users.get(token)
    return user
      ? Response.json(user)
      : Response.json({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' }, { status: 403 })
  }
  throw new Error(`Unexpected request: ${url}`)
}

const { NextRequest } = await import('next/server')
const { middleware } = await import('../middleware.ts')

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwt = (payload) => `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ exp: 9999999999, ...payload })}.c2ln`
const session = (token, expiresAt = 9999999999) => ({
  access_token: token,
  refresh_token: 'refresh',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: expiresAt,
  user: {},
})
const sessionCookie = (token, expiresAt) =>
  `sb-proj-auth-token=base64-${encode(session(token, expiresAt))}`
const refreshedToken = jwt({ sub: 'user-1', refreshed: true })

function request(path, { cookie, ip = '1.1.1.1', method = 'GET' } = {}) {
  return new NextRequest(`https://app.test${path}`, {
    method,
    headers: {
      'user-agent': 'Mozilla/5.0',
      accept: '*/*',
      'accept-language': 'en',
      'x-forwarded-for': ip,
      ...(cookie ? { cookie } : {}),
    },
  })
}

async function statuses(count, path, options) {
  const result = []
  for (let i = 0; i < count; i += 1) result.push((await middleware(request(path, options))).status)
  return result
}

beforeEach(() => {
  redis = createFakeUpstash()
  supabaseCalls = 0
  users.clear()
})

test('password reset requests are limited to 3 per hour', async () => {
  assert.deepEqual(await statuses(4, '/api/auth/password-reset', { method: 'POST' }), [200, 200, 200, 429])
})

test('a forged admin or premium cookie does not lift any limit', async () => {
  const forged = jwt({ sub: 'x', role: 'admin', app_metadata: { role: 'admin' }, user_metadata: { role: 'admin' } })
  const options = { method: 'POST', cookie: sessionCookie(forged) }
  assert.deepEqual(await statuses(4, '/api/auth/password-reset', options), [200, 200, 200, 429])
  assert.ok([...redis.sets.keys()].some((key) => key.endsWith(':global:ip:1.1.1.1')))
})

test('a verified user cannot make themselves admin through user_metadata', async () => {
  const token = jwt({ sub: 'user-1' })
  users.set(token, { id: 'user-1', app_metadata: {}, user_metadata: { role: 'admin', plan: 'premium' } })
  const response = await middleware(request('/api/home', { cookie: sessionCookie(token) }))
  assert.equal(response.headers.get('x-ratelimit-limit'), '1000')
  assert.ok([...redis.sets.keys()].some((key) => key.endsWith(':global:user:user-1')))
})

test('an admin confirmed by Supabase is not limited', async () => {
  const token = jwt({ sub: 'admin-1' })
  users.set(token, { id: 'admin-1', app_metadata: { role: 'admin' } })
  const options = { method: 'POST', cookie: sessionCookie(token) }
  assert.deepEqual(await statuses(5, '/api/auth/password-reset', options), [200, 200, 200, 200, 200])
})

test('opening the reset and verify pages never uses up attempts', async () => {
  assert.deepEqual(new Set(await statuses(20, '/reset-password')), new Set([200]))
  assert.deepEqual(new Set(await statuses(20, '/verify-email')), new Set([200]))
  assert.equal(redis.sets.size, 0)
})

test('loading Home and moving to Search stays under the search limit', async () => {
  const path = `/api/saavn-fallback?path=${encodeURIComponent('/search/songs?query=hits&limit=50')}`
  assert.deepEqual(new Set(await statuses(80, path)), new Set([200]))
})

test('floods are rejected before Supabase is asked to verify anything', async () => {
  const options = { cookie: sessionCookie(jwt({ sub: 'x' })) }
  await statuses(240, '/api/home', options)
  const before = supabaseCalls
  assert.deepEqual(await statuses(5, '/api/home', options), [429, 429, 429, 429, 429])
  assert.equal(supabaseCalls, before)
})

test('a session refreshed during a rate-limited or redirected request still reaches the browser', async () => {
  users.set(refreshedToken, { id: 'user-1', app_metadata: {}, email_confirmed_at: null })
  const cookie = sessionCookie(jwt({ sub: 'user-1', exp: 1 }), 1)
  await statuses(3, '/api/auth/password-reset', { method: 'POST' })

  const limited = await middleware(request('/api/auth/password-reset', { method: 'POST', cookie }))
  assert.equal(limited.status, 429)
  assert.match(limited.headers.get('set-cookie') || '', /sb-proj-auth-token/)

  const redirected = await middleware(request('/library', { cookie }))
  assert.equal(redirected.status, 307)
  assert.match(redirected.headers.get('location'), /\/verify-email/)
  assert.match(redirected.headers.get('set-cookie') || '', /sb-proj-auth-token/)
})
