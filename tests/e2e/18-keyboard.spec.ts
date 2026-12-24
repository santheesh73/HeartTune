import { audioState, expect, expectPlaying, nowPlaying, openAlbum, row, signIn, test } from './harness'

test('a song can be reached, played and paused with the keyboard', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  const title = row(page, 'Broken Rivers').locator('.song-row-title')
  await row(page, 'Golden Rivers').getByRole('button').last().focus()
  for (let i = 0; i < 4 && !(await title.evaluate((el) => el === document.activeElement)); i += 1) {
    await page.keyboard.press('Tab')
  }
  await expect(title).toBeFocused()
  expect(await title.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid')

  await page.keyboard.press('Enter')
  await expectPlaying(page, 'Broken Rivers')
  await expect(title).toHaveAccessibleName('Pause Broken Rivers')
  await page.keyboard.press('Space')
  await expect.poll(async () => (await audioState(page)).paused).toBe(true)
  await expect(title).toHaveAccessibleName('Play Broken Rivers')
})

test('every way to click a song plays it once', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  for (const [name, part] of [['Golden Rivers', '.song-row-title'], ['Broken Rivers', '.song-row-thumb-wrap'], ['Endless Rivers', '.song-row-artist']]) {
    await row(page, name).locator(part).click()
    await expectPlaying(page, name)
    // The same click on the song that plays pauses it, and does so once.
    await row(page, name).locator(part).click()
    await expect.poll(async () => (await audioState(page)).paused).toBe(true)
  }
})

test('the main buttons of the full player have names', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Golden Rivers').click()
  await expectPlaying(page, 'Golden Rivers')
  await nowPlaying(page).click()
  const controls = page.locator('.player-fullscreen-controls')
  await controls.getByRole('button', { name: 'Pause', exact: true }).click()
  await controls.getByRole('button', { name: 'Play', exact: true }).click()
  await controls.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.locator('.player-fullscreen .title')).toHaveText('Broken Rivers')
  await controls.getByRole('button', { name: 'Previous', exact: true }).click()
  await expect(page.locator('.player-fullscreen .title')).toHaveText('Golden Rivers')
})
