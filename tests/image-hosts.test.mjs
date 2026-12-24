import test from 'node:test'
import assert from 'node:assert/strict'
import matcher from 'next/dist/shared/lib/match-remote-pattern.js'
import config from '../next.config.mjs'

const allowed = (url) => matcher.hasRemoteMatch([], config.images.remotePatterns, new URL(url))

test('the image service serves the artwork hosts the app uses, over HTTPS only', () => {
  for (const url of [
    'https://c.saavncdn.com/001/cover-500x500.jpg',
    'https://static.saavncdn.com/_i/share-image-2.png',
    'https://wsrv.nl/?url=c.saavncdn.com/001/cover-500x500.jpg&w=500',
    'https://i.scdn.co/image/ab67616d',
    'https://image-cdn-ak.spotifycdn.com/image/ab67706c',
    'https://i.ytimg.com/vi/abc/hqdefault.jpg',
  ]) {
    assert.ok(allowed(url), url)
    assert.ok(!allowed(url.replace('https:', 'http:')), `HTTP ${url}`)
  }
  assert.ok(!allowed('https://evil.example/a.png'))
  assert.ok(!allowed('https://saavncdn.com.evil.example/a.png'))
})
