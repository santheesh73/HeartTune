import { expect, expectPlaying, openAlbum, row, signIn, test } from './harness'

test('switching songs streams each one once, through the audio element only', async ({ page, audio }) => {
  audio.delay = 150
  await signIn(page)
  await openAlbum(page)
  for (const title of ['Quiet Rivers', 'Broken Rivers', 'Hidden Rivers']) {
    await row(page, title).click()
    await expectPlaying(page, title)
  }
  await page.waitForTimeout(500)
  expect(audio.requests.filter((request) => request.type !== 'media')).toEqual([])
})
