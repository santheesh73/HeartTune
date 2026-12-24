import type { Page } from '@playwright/test'
import { audioState, clickNext, expect, expectPlaying, markNext, openAlbum, row, signIn, test } from './harness'

async function download(page: Page, title: string) {
  await row(page, title).getByRole('button', { name: `More options for ${title}` }).locator('visible=true').click()
  await page.locator('.song-action-sheet-item', { hasText: /download/i }).first().click()
  await page.getByRole('button', { name: 'Download inside app' }).click()
  await expect(page.getByText('Available offline', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Close dialog' }).click()
}

test('a downloaded song plays from the device, and offline the others are skipped', async ({ page, context, audio }) => {
  await signIn(page)
  await openAlbum(page)
  await download(page, 'Endless Rivers')

  await row(page, 'Quiet Rivers').click()
  await expectPlaying(page, 'Quiet Rivers')
  await markNext(page)
  audio.requests.length = 0

  await context.setOffline(true)
  audio.fails = () => true
  await clickNext(page)
  await expectPlaying(page, 'Endless Rivers')
  expect((await audioState(page)).src).toMatch(/^blob:/)
  expect(audio.requests).toEqual([])
  await context.setOffline(false)
})
