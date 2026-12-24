// Preloaded into the Next server (NODE_OPTIONS=--import). Answers every outside service the server
// calls, and logs each outside request so tests can check what left the machine.
import { appendFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { answer } from './catalogue.mjs'
import { png } from './media.mjs'

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0'])
const log = (entry) => {
  if (process.env.E2E_OUTBOUND_LOG) appendFileSync(process.env.E2E_OUTBOUND_LOG, `${JSON.stringify(entry)}\n`)
}
const json = (body, status = 200) => Response.json(body, { status })

const LYRICS = {
  id: 1,
  trackName: 'Stub',
  artistName: 'Stub',
  duration: 30,
  instrumental: false,
  plainLyrics: 'First stub line\nSecond stub line\nThird stub line',
  syncedLyrics: '[00:01.00] First stub line\n[00:08.00] Second stub line\n[00:16.00] Third stub line',
}

const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (LOCAL.has(url.hostname)) return realFetch(input, init)

  const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined))
  log({ via: 'fetch', url: url.href, cookie: headers.get('cookie') || '' })

  if (url.hostname === 'www.jiosaavn.com') return json(answer(url.searchParams))
  if (url.hostname === 'lrclib.net') return json(url.pathname.endsWith('/search') ? [LYRICS] : LYRICS)
  if (url.hostname.endsWith('.saavncdn.com') || url.hostname === 'wsrv.nl') {
    return new Response(png(url.pathname), { headers: { 'Content-Type': 'image/png' } })
  }
  return json({ error: `No stub for ${url.hostname}` }, 503)
}

// Next proxies rewrites with http.request, not fetch.
for (const module of [http, https]) {
  const realRequest = module.request
  module.request = function (...args) {
    const [first, second] = args
    const options = typeof first === 'string' || first instanceof URL ? { ...second, hostname: new URL(first).hostname } : first
    const host = String(options.hostname || options.host || 'localhost').replace(/:\d+$/, '')
    if (!LOCAL.has(host)) log({ via: 'http', url: `${host}${options.path || ''}`, cookie: String(options.headers?.cookie || '') })
    return realRequest.apply(this, args)
  }
}
