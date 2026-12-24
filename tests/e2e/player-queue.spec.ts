import type { Page } from '@playwright/test'
import { audioState, clickNext, expect, expectPlaying, markNext, nowPlaying, openAlbum, row, signIn, test } from './harness'

async function start(page: Page, title: string) {
  await signIn(page)
  await openAlbum(page)
  await row(page, title).click()
  await expectPlaying(page, title)
  await markNext(page)
}

const finishSong = (page: Page) =>
  page.locator('audio').evaluate((audio: HTMLAudioElement) => {
    audio.currentTime = audio.duration - 0.3
  })

test('repeat all goes from the last song to the first', async ({ page }) => {
  // Without recommendations nothing is added to the queue behind the album.
  await page.route('**/api/**', (route) => (route.request().url().includes('albums') ? route.fallback() : route.abort()))
  await start(page, 'Gentle Rivers')
  await page.locator('.repeat-btn:visible').first().click()
  await finishSong(page)
  await expectPlaying(page, 'Quiet Rivers')
})

test('repeat one plays the same song again', async ({ page }) => {
  await start(page, 'Quiet Rivers')
  await page.locator('.repeat-btn:visible').first().click()
  await page.locator('.repeat-btn:visible').first().click()
  await finishSong(page)
  await expect.poll(async () => (await audioState(page)).time).toBeLessThan(5)
  await expectPlaying(page, 'Quiet Rivers')
})

test('shuffle does not play a song twice', async ({ page }) => {
  await start(page, 'Quiet Rivers')
  await page.locator('.shuffle-btn:visible').last().click()
  const heard = [await nowPlaying(page).textContent()]
  for (let i = 0; i < 9; i += 1) {
    await clickNext(page)
    await expect(nowPlaying(page)).not.toHaveText(heard.at(-1) as string)
    heard.push(await nowPlaying(page).textContent())
  }
  expect(new Set(heard).size).toBe(10)
  expect(heard.slice(0, 4)).not.toEqual(['Quiet Rivers', 'Golden Rivers', 'Broken Rivers', 'Endless Rivers'])
})

test('after the last song, similar songs follow', async ({ page }) => {
  await start(page, 'Gentle Rivers')
  await finishSong(page)
  await expect(nowPlaying(page)).not.toHaveText('Gentle Rivers', { timeout: 15_000 })
  await expectPlaying(page)
  // They come from outside the album, whose songs have all been in the queue.
  await expect(nowPlaying(page)).not.toContainText('Rivers')
})
