import test from 'node:test'
import assert from 'node:assert/strict'
import { stubModule } from './helpers/load-ts.mjs'

stubModule('lib/monitoring', 'export const auditLog = async () => {}')
stubModule(
  'lib/supabase',
  `const query = {
    select: () => query,
    eq: (_column, id) => { globalThis.asked.id = id; return query },
    setHeader: (name, value) => { globalThis.asked[name] = value; return query },
    maybeSingle: () => globalThis.reply(),
  }
  export const supabase = { from: () => query }`
)
const { isUserBanned } = await import('../src/services/profileService.ts')

const check = (reply) => {
  globalThis.asked = {}
  globalThis.reply = reply
  return isUserBanned('user-1', 'token-1')
}

test('reports the ban flag, asking with the token of the ended session', async () => {
  assert.equal(await check(async () => ({ data: { is_banned: true } })), true)
  assert.deepEqual(globalThis.asked, { id: 'user-1', Authorization: 'Bearer token-1' })
  assert.equal(await check(async () => ({ data: { is_banned: false } })), false)
})

test('does not call someone banned when the check itself fails', async () => {
  assert.equal(await check(async () => ({ data: null, error: { message: 'JWT expired' } })), false)
  assert.equal(await check(async () => { throw new TypeError('fetch failed') }), false)
})
