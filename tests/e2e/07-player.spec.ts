import type { Page } from '@playwright/test'
import { audioState, clickNext, expect, expectPlaying, isMobile, markNext, nowPlaying, openAlbum, pauseButton, playButton, row, signIn, test } from './harness'

const spinner = (page: Page) => page.locator('.main-content .song-row:visible .animate-spin')

async function start(page: Page, title = 'Quiet Rivers') {
  await signIn(page)
  await openAlbum(page)
  await row(page, title).click()
  await expectPlaying(page, title)
  await markNext(page)
}

test('bug 7: each click on Next moves one song, even while a song is loading', async ({ page, audio }) => {
  await start(page)
  audio.delay = 2500
  for (let i = 0; i < 3; i += 1) {
    await clickNext(page)
    await page.waitForTimeout(250)
  }
  await expect(nowPlaying(page)).toHaveText('Endless Rivers')
  await expectPlaying(page, 'Endless Rivers')
  await clickNext(page, 3)
  await expectPlaying(page, 'Burning Rivers')
})

test('bug 7: a click and the end of the song together move one song only', async ({ page, audio }) => {
  await start(page)
  // The click comes first, and the song ends while the next one loads.
  audio.delay = 1500
  await clickNext(page)
  await page.locator('audio').evaluate((element) => element.dispatchEvent(new Event('ended')))
  await expectPlaying(page, 'Golden Rivers')

  // The song ends first, and the click aimed at it comes just after.
  await page.evaluate(() => {
    const element = document.querySelector('audio') as HTMLAudioElement
    const next = document.querySelector<HTMLButtonElement>('[data-test-next]')
    element.addEventListener('ended', () => setTimeout(() => next?.click(), 60), { once: true })
    element.currentTime = element.duration - 0.3
  })
  await expectPlaying(page, 'Broken Rivers')
  await page.waitForTimeout(500)
  await expect(nowPlaying(page)).toHaveText('Broken Rivers')
})

test('bug 8: pausing while a song loads clears its spinner', async ({ page, audio }) => {
  await signIn(page)
  await openAlbum(page)
  audio.delay = 2000
  await row(page, 'Broken Rivers').click()
  await expect(spinner(page)).toHaveCount(1)
  await pauseButton(page).click()
  await expect(playButton(page)).toBeVisible()
  await expect(spinner(page)).toHaveCount(0)
  await page.waitForTimeout(2500)
  expect((await audioState(page)).paused).toBe(true)

  await playButton(page).click()
  await expectPlaying(page, 'Broken Rivers')
  await expect(spinner(page)).toHaveCount(0)
})

test('bug 9: when nothing plays, the player stops, says so, and can try again', async ({ page, audio }) => {
  await signIn(page)
  await openAlbum(page)
  audio.fails = () => true
  await row(page, 'Quiet Rivers').click()
  await expect(page.getByText("Couldn't play this song. Check your connection and try again.")).toBeVisible({ timeout: 15_000 })
  await expect(playButton(page)).toBeVisible()
  await expect(pauseButton(page)).toHaveCount(0)
  await expect(spinner(page)).toHaveCount(0)
  expect(await page.evaluate(() => navigator.mediaSession.playbackState)).toBe('paused')
  // Four songs, each with three qualities, and then it stops asking.
  expect(new Set(audio.requests.map((request) => request.url)).size).toBe(12)

  audio.fails = () => false
  const title = (await nowPlaying(page).textContent()) as string
  await playButton(page).click()
  await expectPlaying(page, title)
  await expect(pauseButton(page)).toBeVisible()
})

test('bug 20a: a song plays in a lower quality when the best one is missing', async ({ page, audio }) => {
  await start(page)
  audio.fails = (url) => url.includes('_320')
  await clickNext(page)
  await expectPlaying(page, 'Golden Rivers')
  expect((await audioState(page)).src).toContain('s5001n1_160')

  audio.fails = (url) => !url.includes('_96')
  await clickNext(page, 2)
  await expectPlaying(page, 'Endless Rivers')
  expect((await audioState(page)).src).toContain('s5001n3_96')
})

test('a song without any working stream is skipped', async ({ page, audio }) => {
  await start(page)
  audio.fails = (url) => url.includes('s5001n1_')
  await clickNext(page)
  await expectPlaying(page, 'Broken Rivers')
})

test('a stream that breaks while playing goes on from the same place', async ({ page }) => {
  await start(page)
  await page.locator('audio').evaluate((element: HTMLAudioElement) => {
    element.currentTime = 12
  })
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(12)
  await page.locator('audio').evaluate((element) => element.dispatchEvent(new Event('error')))
  await expect.poll(async () => (await audioState(page)).src).toContain('s5001n0_160')
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(12)
  expect((await audioState(page)).time).toBeLessThan(20)
  await expect(nowPlaying(page)).toHaveText('Quiet Rivers')
})

test('the last song keeps playing until the next one is found', async ({ page }) => {
  await signIn(page)
  await page.evaluate(() => {
    const song = {
      id: 's5002n4',
      name: 'Hidden Windows',
      type: 'song',
      duration: 30,
      language: 'hindi',
      album: { id: '5002', name: 'Neon Harbour' },
      artists: { primary: [{ id: '459320', name: 'Arijit Singh' }], all: [] },
      image: [],
      downloadUrl: [],
    }
    localStorage.setItem('hearttune-liked-songs:local-ann-example-com', JSON.stringify([song]))
  })
  await openAlbum(page)
  await row(page, 'Quiet Rivers').click()
  await expectPlaying(page, 'Quiet Rivers')

  await page.route(/saavn-fallback\?path=%2Fsongs/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    await route.continue()
  })
  await page.locator(isMobile(page) ? 'a[href="/library"]:visible' : 'a[href="/liked"]:visible').first().click()
  if (isMobile(page)) await page.locator('a[href="/liked"]:visible').first().click()
  await row(page, 'Hidden Windows').click()
  await expect(spinner(page)).toHaveCount(1)
  const before = await audioState(page)
  expect(before).toMatchObject({ paused: false, src: expect.stringContaining('s5001n0') })
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(before.time + 0.5)
  await expect(nowPlaying(page)).toHaveText('Quiet Rivers')
  await expectPlaying(page, 'Hidden Windows')
  await expect(spinner(page)).toHaveCount(0)
})
