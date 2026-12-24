import { audioState, expect, expectPlaying, openAlbum, pauseButton, playButton, row, signIn, test } from './harness'

test('a pause from the system stays paused until the listener presses Play', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Quiet Rivers').click()
  await expectPlaying(page, 'Quiet Rivers')

  await page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.pause())
  await expect(playButton(page)).toBeVisible()
  expect(await page.evaluate(() => navigator.mediaSession.playbackState)).toBe('paused')

  // Longer than the last of the six timers that used to restart it.
  const { time } = await audioState(page)
  await page.waitForTimeout(6500)
  expect(await audioState(page)).toMatchObject({ paused: true, time })
  await expect(playButton(page)).toBeVisible()

  await playButton(page).click()
  await expect(pauseButton(page)).toBeVisible()
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(time)
})

test('the next song starts by itself when one ends', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Quiet Rivers').click()
  await expectPlaying(page, 'Quiet Rivers')
  await page.locator('audio').evaluate((audio: HTMLAudioElement) => {
    audio.currentTime = audio.duration - 0.4
  })
  await expectPlaying(page, 'Golden Rivers')
  await expect(pauseButton(page)).toBeVisible()
})

test('the pause button pauses for good, on screen and on the lock screen', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Quiet Rivers').click()
  await expectPlaying(page, 'Quiet Rivers')
  await pauseButton(page).click()
  await expect(playButton(page)).toBeVisible()
  const { time } = await audioState(page)
  // Data that arrives late must not start it again.
  await page.locator('audio').evaluate((audio) => ['waiting', 'stalled', 'canplay'].forEach((name) => audio.dispatchEvent(new Event(name))))
  await page.waitForTimeout(4000)
  expect(await audioState(page)).toMatchObject({ paused: true, time })
  expect(await page.evaluate(() => navigator.mediaSession.playbackState)).toBe('paused')
})
