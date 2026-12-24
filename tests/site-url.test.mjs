import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { stubModule } from './helpers/load-ts.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'key'
stubModule(
  '@supabase/supabase-js',
  `export const createClient = () => ({
    auth: { resetPasswordForEmail: async (email, options) => { globalThis.resetMail = { email, ...options }; return { error: null } } },
  })`
)
const { getSiteUrl } = await import('../src/lib/siteUrl.ts')
const { POST } = await import('../src/app/api/auth/password-reset/route.ts')

beforeEach(() => {
  delete process.env.NEXT_PUBLIC_SITE_URL
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL
  delete process.env.PORT
  globalThis.resetMail = null
})

test('the site URL is the configured one, then the Vercel domain, then localhost', () => {
  assert.equal(getSiteUrl(), 'http://localhost:3000')
  process.env.VERCEL_PROJECT_PRODUCTION_URL = 'music.example'
  assert.equal(getSiteUrl(), 'https://music.example')
  process.env.NEXT_PUBLIC_SITE_URL = 'https://www.music.example/'
  assert.equal(getSiteUrl(), 'https://www.music.example')
})

test('a password-reset mail links to our site, whatever host the request names', async () => {
  process.env.VERCEL_PROJECT_PRODUCTION_URL = 'music.example'
  const response = await POST(
    new Request('https://evil.example/api/auth/password-reset', {
      method: 'POST',
      headers: { host: 'evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' },
      body: JSON.stringify({ email: 'ann@example.com' }),
    })
  )
  assert.equal(response.status, 200)
  assert.deepEqual(globalThis.resetMail, {
    email: 'ann@example.com',
    redirectTo: 'https://music.example/reset-password',
  })
})
