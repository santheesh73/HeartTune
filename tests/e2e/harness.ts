import { test as base, expect, type Locator, type Page, type Route } from '@playwright/test'
import { SONG_SECONDS } from './catalogue.mjs'
import { png, wav } from './media.mjs'

const AUDIO = wav(SONG_SECONDS)

interface AudioServer {
  /** Milliseconds each stream waits before it answers. */
  delay: number
  /** Streams whose URL this returns true for answer 404. */
  fails: (url: string) => boolean
  /** Every request for a stream: 'media' for <audio>, 'fetch' for fetch(). */
  requests: { url: string; type: string }[]
}

function serveAudio(audio: AudioServer) {
  return async (route: Route) => {
    const request = route.request()
    const url = request.url()
    const headers = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' }

    if (/\.(jpg|jpeg|png|webp)(\?|$)/.test(url)) {
      return route.fulfill({ status: 200, headers, contentType: 'image/png', body: png(new URL(url).pathname) })
    }

    audio.requests.push({ url, type: request.resourceType() })
    if (audio.delay) await new Promise((resolve) => setTimeout(resolve, audio.delay))
    if (audio.fails(url)) return route.fulfill({ status: 404, headers, body: '' }).catch(() => {})

    const range = /bytes=(\d+)-(\d*)/.exec(request.headers().range || '')
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), AUDIO.length - 1) : AUDIO.length - 1
    // The page may have moved on to another song by now.
    return route
      .fulfill({
        status: range ? 206 : 200,
        headers: {
          ...headers,
          'Accept-Ranges': 'bytes',
          ...(range ? { 'Content-Range': `bytes ${start}-${end}/${AUDIO.length}` } : {}),
        },
        contentType: 'audio/wav',
        body: AUDIO.subarray(start, end + 1),
      })
      .catch(() => {})
  }
}

export const test = base.extend<{ audio: AudioServer; problems: string[] }>({
  audio: [
    async ({ context }, provide) => {
      const audio: AudioServer = { delay: 0, fails: () => false, requests: [] }
      await context.route(/https:\/\/([a-z0-9-]+\.)*saavncdn\.com\//, serveAudio(audio))
      await context.route(/https:\/\/(wsrv\.nl|api\.dicebear\.com)\//, (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: png(route.request().url()) })
      )
      await provide(audio)
    },
    { auto: true },
  ],
  /** Console errors and uncaught exceptions, for tests that check there are none. */
  problems: async ({ page }, provide) => {
    const problems: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text())
    })
    page.on('pageerror', (error) => problems.push(String(error)))
    await provide(problems)
  },
})

export { expect }

export const isMobile = (page: Page) => (page.viewportSize()?.width || 0) < 900

export async function signIn(page: Page, email = 'ann@example.com', path = '/login') {
  await page.goto(path)
  await page.getByPlaceholder('Email address').fill(email)
  await page.getByPlaceholder('Password').fill('Correct-Horse-9')
  await page.getByRole('button', { name: 'Sign In' }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

/** The page on screen. Home, Search, Library and others stay mounted while hidden. */
export const screen = (page: Page) => page.locator('.main-content .page:visible').first()

export const row = (page: Page, title: string): Locator =>
  page.locator('.main-content .song-row:visible').filter({ hasText: title }).first()

export async function openAlbum(page: Page, id = '5001') {
  await page.goto(`/album/${id}`)
  await expect(page.locator('.album-page .song-row').first()).toBeVisible()
}

export const nowPlaying = (page: Page) => page.locator('.player-bar .player-title')

export const audioState = (page: Page) =>
  page.locator('audio').evaluate((audio: HTMLAudioElement) => ({
    src: audio.src,
    paused: audio.paused,
    time: audio.currentTime,
  }))

/** Waits until sound is really coming out: not paused, and the clock moves. */
export async function expectPlaying(page: Page, title?: string) {
  if (title) await expect(nowPlaying(page)).toHaveText(title)
  await expect.poll(async () => (await audioState(page)).time, { timeout: 15_000 }).toBeGreaterThan(0.2)
  expect((await audioState(page)).paused).toBe(false)
}

export const playButton = (page: Page) => page.locator('.player-bar').getByRole('button', { name: 'Play', exact: true })
export const pauseButton = (page: Page) => page.locator('.player-bar').getByRole('button', { name: 'Pause', exact: true })

/** The small player on a phone has no Next button, so this opens the full one there. */
export async function markNext(page: Page) {
  if (isMobile(page)) await page.locator('.player-bar .player-title').click()
  const bar = isMobile(page) ? '.player-fullscreen-controls' : '.player-controls-center, .player-bar'
  const next = page.locator(bar).locator('button:has(svg.lucide-skip-forward)').locator('visible=true').first()
  await next.evaluate((button) => button.setAttribute('data-test-next', ''))
}

/** Clicks Next without waiting for anything in between. */
export const clickNext = (page: Page, times = 1) =>
  page.locator('[data-test-next]').evaluate((button: HTMLButtonElement, count) => {
    for (let i = 0; i < count; i += 1) button.click()
  }, times)
