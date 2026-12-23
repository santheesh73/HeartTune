import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createFakeUpstash, stubModule } from './helpers/load-ts.mjs'

process.env.UPSTASH_REDIS_REST_URL = 'https://redis.test'
process.env.UPSTASH_REDIS_REST_TOKEN = 'token'

let redis
globalThis.fetch = async (_url, init) => {
  const encodeResult = (value) =>
    typeof value === 'string'
      ? value === 'OK' ? value : Buffer.from(value).toString('base64')
      : Array.isArray(value) ? value.map(encodeResult) : value
  const encodeReply = (reply) => ({ result: encodeResult(reply.result) })
  const reply = redis.handle(init.body)
  return Response.json(Array.isArray(reply) ? reply.map(encodeReply) : encodeReply(reply))
}

stubModule(
  'utils/supabase/server',
  `export const createClient = async () => ({
    auth: { getUser: async () => ({ data: { user: globalThis.testUserId ? { id: globalThis.testUserId } : null } }) },
  })`
)
const { POST } = await import('../src/app/api/redis/batch/route.ts')

const call = async (userId, body) => {
  globalThis.testUserId = userId
  const response = await POST(
    new Request('https://app.test/api/redis/batch', { method: 'POST', body: JSON.stringify(body) })
  )
  return { status: response.status, ...(await response.json()) }
}

beforeEach(() => {
  redis = createFakeUpstash()
})

test('signed-out callers cannot read, write or delete', async () => {
  redis.values.set('artwork:v3:x', 'image')
  for (const body of [
    { action: 'GET', keys: ['artwork:v3:x'] },
    { action: 'SET', items: [{ key: 'artwork:v3:x', value: 'bad' }] },
    { action: 'DEL_PREFIX', prefix: 'artwork' },
  ]) {
    assert.equal((await call(null, body)).status, 401)
  }
  assert.deepEqual([...redis.values], [['artwork:v3:x', 'image']])
})

test('a user reads back what they cached, and nobody else can', async () => {
  await call('alice', { action: 'SET', items: [{ key: 'home:trending', value: { title: 'Hits' }, ttlSeconds: 60 }] })
  assert.deepEqual((await call('alice', { action: 'GET', keys: ['home:trending', 'missing'] })).data, {
    'home:trending': { title: 'Hits' },
    missing: null,
  })
  assert.deepEqual((await call('bob', { action: 'GET', keys: ['home:trending'] })).data, { 'home:trending': null })
  assert.deepEqual((await call('bob', { action: 'GET', keys: ['user-cache:alice:home:trending'] })).data, {
    'user-cache:alice:home:trending': null,
  })
})

test('clearing only removes matching keys in the caller namespace', async () => {
  redis.values.set('user-cache:alice:mix:alice:1', '1')
  redis.values.set('user-cache:alice:home:trending', '1')
  redis.values.set('user-cache:bob:mix:alice:1', '1')
  redis.sets.set('hearttune:rate-limit:global:user:alice', 5)

  await call('alice', { action: 'DEL_PREFIX', prefix: 'alice' })
  assert.deepEqual([...redis.values.keys()], ['user-cache:alice:home:trending', 'user-cache:bob:mix:alice:1'])

  await call('alice', { action: 'DEL_PREFIX', prefix: '***' })
  await call('alice', { action: 'DEL_PREFIX', prefix: 'rate-limit' })
  assert.equal(redis.values.size, 2)
  assert.equal(redis.sets.size, 1)
})

test('malformed and oversized input is rejected', async () => {
  for (const body of [
    { action: 'GET', keys: 'home' },
    { action: 'GET', keys: Array(51).fill('home:x') },
    { action: 'GET', keys: [{}] },
    { action: 'SET', items: [null] },
    { action: 'SET', items: [{ key: 'home:x', value: 'x'.repeat(1024 * 1024) }] },
    { action: 'DEL', keys: ['home:x'] },
    null,
  ]) {
    assert.equal((await call('alice', body)).status, 400, JSON.stringify(body)?.slice(0, 80))
  }
})
