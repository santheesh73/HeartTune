import test from 'node:test'
import assert from 'node:assert/strict'
import { stubModule } from './helpers/load-ts.mjs'

stubModule('@sentry/nextjs', 'export const captureException = () => {}')
const supabaseStub = `
  const calls = (globalThis.calls = [])
  export const supabase = {
    auth: {
      signInWithPassword: async () => globalThis.signIn,
      signOut: async () => ({ error: null }),
      getSession: async () => ({ data: { session: globalThis.session } }),
    },
    rpc: async (name, args) => { calls.push([name, args]); return { error: null } },
    from: (table) => ({ insert: async (row) => { calls.push([table, row]); return { error: null } } }),
  }`
stubModule('lib/supabase', supabaseStub)
stubModule('./supabase', "export { supabase } from " + JSON.stringify(`data:text/javascript,${encodeURIComponent(supabaseStub)}`))
const { loginUser } = await import('../src/services/authService.ts')

const login = async (signIn, session = null) => {
  Object.assign(globalThis, { signIn, session })
  const result = await loginUser('a@example.com', 'secret-password').catch((error) => error.message)
  await new Promise((resolve) => setTimeout(resolve, 20))
  return { result, calls: globalThis.calls.splice(0) }
}

test('a failed sign-in is recorded without a session and without the password', async () => {
  const { result, calls } = await login({ data: {}, error: { message: 'Invalid login credentials' } })
  assert.equal(result, 'Invalid login credentials')
  assert.deepEqual(calls, [['log_failed_login', { p_email: 'a@example.com' }]])
})

test('a successful sign-in is recorded for the signed-in user', async () => {
  const user = { id: 'user-1', email_confirmed_at: '2026-01-01' }
  const { calls } = await login({ data: { user }, error: null }, { user })
  assert.deepEqual(calls, [
    ['security_logs', { user_id: 'user-1', event_type: 'login_success', action: 'login_success' }],
  ])
})
