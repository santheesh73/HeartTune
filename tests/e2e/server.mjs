// Builds and starts the production server the tests run against: no Supabase, no outside services.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const next = createRequire(import.meta.url).resolve('next/dist/bin/next')
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }
// An empty value also stops Next from reading the same name out of .env.local.
for (const name of [
  'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
  'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'NEXT_PUBLIC_SENTRY_DSN', 'SENTRY_DSN',
  'NEXT_PUBLIC_SAAVN_API_URL', 'NEXT_PUBLIC_SITE_URL', 'VERCEL_PROJECT_PRODUCTION_URL',
]) env[name] = ''

const run = (args, extra) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [next, ...args], { stdio: 'inherit', env: { ...env, ...extra } })
    const stop = () => child.kill('SIGTERM')
    process.on('SIGTERM', stop)
    process.on('SIGINT', stop)
    child.on('exit', (code) => resolve(code ?? 1))
  })

if (process.env.E2E_SKIP_BUILD !== '1') {
  const code = await run(['build'])
  if (code !== 0) process.exit(code)
}

if (env.E2E_OUTBOUND_LOG) writeFileSync(env.E2E_OUTBOUND_LOG, '')
process.exit(
  await run(['start', '-p', process.env.E2E_PORT || '3210'], {
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import ${new URL('./stub.mjs', import.meta.url).href}`.trim(),
  })
)
