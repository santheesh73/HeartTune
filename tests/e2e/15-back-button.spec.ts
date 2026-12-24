import type { Page } from '@playwright/test'
import { expect, expectPlaying, nowPlaying, openAlbum, row, signIn, test } from './harness'

const player = (page: Page) => page.locator('.player-fullscreen')
const lyrics = (page: Page) => page.getByRole('button', { name: 'Back to Now Playing' })
const queue = (page: Page) => page.locator('.player-fullscreen-topbar').getByRole('button', { name: 'Close queue' })
const inPlayer = (page: Page, name: string) => player(page).getByRole('button', { name, exact: true }).first()

/** Home, then an album with a song playing and the page scrolled down a bit. */
async function start(page: Page) {
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Golden Rivers').click()
  await expectPlaying(page, 'Golden Rivers')
  await page.locator('.main-content').evaluate((main) => main.scrollTo(0, 60))
}

async function openPlayer(page: Page) {
  await nowPlaying(page).click()
  await expect(inPlayer(page, 'Minimize player')).toBeVisible()
}

const page5001 = async (page: Page) => {
  await expect(page).toHaveURL(/\/album\/5001$/)
  expect(await page.locator('.main-content').evaluate((main) => main.scrollTop)).toBe(60)
}

test('Back closes the lyrics, then the queue, then the player, and leaves the page alone', async ({ page }) => {
  await start(page)
  await openPlayer(page)
  await inPlayer(page, 'View queue').click()
  await expect(queue(page)).toBeVisible()
  await page.goBack()
  await expect(queue(page)).toHaveCount(0)
  await expect(player(page)).toBeVisible()

  await inPlayer(page, 'View lyrics').click()
  await expect(lyrics(page)).toBeVisible()
  await page.goBack()
  await expect(lyrics(page)).toHaveCount(0)
  await expect(player(page)).toBeVisible()

  await page.goBack()
  await expect(player(page)).toHaveCount(0)
  await page5001(page)
  await expectPlaying(page, 'Golden Rivers')

  await page.goBack()
  await expect(page).not.toHaveURL(/album/)
})

test('closing with a button or Escape leaves no extra Back press', async ({ page }) => {
  await start(page)

  await openPlayer(page)
  await inPlayer(page, 'View lyrics').click()
  await lyrics(page).click()
  await expect(lyrics(page)).toHaveCount(0)
  await inPlayer(page, 'Minimize player').click()
  await expect(player(page)).toHaveCount(0)

  await openPlayer(page)
  await inPlayer(page, 'View queue').click()
  await expect(queue(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(queue(page)).toHaveCount(0)
  await expect(player(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(player(page)).toHaveCount(0)
  await page5001(page)

  await page.goBack()
  await expect(page).not.toHaveURL(/album/)
})

test('a reload with the player open leaves no extra Back press', async ({ page }) => {
  await start(page)
  await openPlayer(page)
  await page.reload()
  await expect(nowPlaying(page)).toBeVisible()
  await expect(player(page)).toHaveCount(0)
  await page.goBack()
  await expect(page).not.toHaveURL(/album/)
})
