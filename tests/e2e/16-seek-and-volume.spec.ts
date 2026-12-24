import type { Locator, Page } from '@playwright/test'
import { SONG_SECONDS } from './catalogue.mjs'
import { audioState, expect, expectPlaying, isMobile, nowPlaying, openAlbum, pauseButton, row, signIn, test } from './harness'

async function startPaused(page: Page) {
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Golden Rivers').click()
  await expectPlaying(page, 'Golden Rivers')
  await pauseButton(page).click()
  await expect.poll(async () => (await audioState(page)).paused).toBe(true)
}

const bar = (page: Page) => page.locator('.player-bar').getByRole('slider', { name: 'Song position' })
const fullBar = (page: Page) => page.locator('.player-fullscreen').getByRole('slider', { name: 'Song position' })
const time = async (page: Page) => (await audioState(page)).time

/** Drags from 20% to 70% of the bar, and away from it on the way, with a finger on a phone. */
async function drag(page: Page, slider: Locator) {
  const box = (await slider.boundingBox())!
  const at = (part: number, away = 0) => ({ x: box.x + box.width * part, y: box.y + box.height / 2 - away })
  const from = at(0.2)
  const to = at(0.7, 80)
  const before = await time(page)

  if (isMobile(page)) {
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
    await touch('touchStart', [from])
    await touch('touchMove', [at(0.4, 40)])
    await touch('touchMove', [to])
    expect(await time(page)).toBe(before)
    await touch('touchEnd', [])
  } else {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 5 })
    expect(await time(page)).toBe(before)
    await page.mouse.up()
  }
  await expect.poll(() => time(page)).toBeGreaterThan(SONG_SECONDS * 0.7 - 0.5)
  expect(await time(page)).toBeLessThan(SONG_SECONDS * 0.7 + 0.5)
}

test('the small player seeks where a drag ends, also outside the bar', async ({ page }) => {
  await startPaused(page)
  await drag(page, bar(page))
  // The drag must not have opened the full player.
  await expect(page.locator('.player-fullscreen')).toHaveCount(0)
})

test('the full player seeks where a drag ends, and by keyboard', async ({ page }) => {
  await startPaused(page)
  await nowPlaying(page).click()
  await expect(fullBar(page)).toBeVisible()
  // The player slides in.
  await expect.poll(() => page.locator('.player-fullscreen').evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(0)
  await drag(page, fullBar(page))

  const slider = fullBar(page)
  await expect(slider).toHaveAttribute('aria-valuemin', '0')
  await expect(slider).toHaveAttribute('aria-valuemax', String(SONG_SECONDS))
  await expect(slider).toHaveAttribute('aria-valuenow', String(Math.round(await time(page))))
  await slider.press('Home')
  await expect.poll(() => time(page)).toBe(0)
  await slider.press('ArrowRight')
  await slider.press('ArrowRight')
  await expect.poll(() => time(page)).toBe(10)
  await slider.press('ArrowLeft')
  await expect.poll(() => time(page)).toBe(5)
})

test('the volume is kept on this device, and a bad saved value is ignored', async ({ page }) => {
  test.skip(isMobile(page), 'phones have no volume bar')
  await startPaused(page)
  const volume = () => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.volume)
  const slider = page.getByRole('slider', { name: 'Volume' })
  await slider.fill('0.35')
  expect(await volume()).toBeCloseTo(0.35)

  await page.reload()
  await expect(slider).toHaveValue('0.35')
  expect(await volume()).toBeCloseTo(0.35)

  await slider.fill('0')
  await page.reload()
  await expect(slider).toHaveValue('0')
  expect(await volume()).toBe(0)
  await page.getByRole('button', { name: /^(Unm|M)ute$/ }).click()
  expect(await volume()).toBeGreaterThan(0)

  for (const bad of ['7', '-1', 'loud', '']) {
    await page.evaluate((value) => localStorage.setItem('hearttune_volume', value), bad)
    await page.reload()
    await expect(slider).toHaveValue('0.8')
    expect(await volume()).toBeCloseTo(0.8)
  }
})
