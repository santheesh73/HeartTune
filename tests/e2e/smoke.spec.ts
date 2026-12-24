import { expect, expectPlaying, openAlbum, row, signIn, test } from './harness'

test('signs in, opens an album and plays a song', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Golden Rivers').click()
  await expectPlaying(page, 'Golden Rivers')
  await expect(page.locator('.album-page .song-row')).toHaveCount(10)
})
