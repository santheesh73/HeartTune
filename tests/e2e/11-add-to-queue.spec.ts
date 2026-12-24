import type { Page } from '@playwright/test'
import { clickNext, expect, expectPlaying, markNext, openAlbum, row, signIn, test } from './harness'

async function choose(page: Page, title: string, action: 'Add to queue' | 'Play next') {
  await row(page, title).getByRole('button', { name: `More options for ${title}` }).locator('visible=true').click()
  await page.locator('.song-action-sheet-item', { hasText: action }).click()
  await expect(page.locator('.song-action-sheet-item')).toHaveCount(0)
}

const queue = (page: Page) =>
  page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('hearttune_queue_state:local-ann-example-com') || '{}')
    return state.queue.slice(state.queueIndex + 1) as { name: string; _userAdded?: boolean; _queueUid?: string }[]
  })

test('songs added to the queue play in the order they were added', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Quiet Rivers').click()
  await expectPlaying(page, 'Quiet Rivers')

  // Golden Rivers is already next. Adding it keeps it first.
  for (const title of ['Golden Rivers', 'Distant Rivers', 'Falling Rivers', 'Electric Rivers']) await choose(page, title, 'Add to queue')
  // Added twice, it stays where it is.
  await choose(page, 'Falling Rivers', 'Add to queue')
  await choose(page, 'Hidden Rivers', 'Play next')

  await markNext(page)
  for (const title of ['Hidden', 'Golden', 'Distant', 'Falling', 'Electric', 'Broken', 'Endless']) {
    await clickNext(page)
    await expectPlaying(page, `${title} Rivers`)
  }
})

test('vibe songs follow the added ones, in their own order', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Quiet Rivers').click()
  await expectPlaying(page, 'Quiet Rivers')
  await choose(page, 'Distant Rivers', 'Add to queue')

  await page.locator('.player-bar .player-title').click()
  if (!(await page.getByRole('button', { name: 'Add Vibe Songs' }).isVisible())) {
    await page.locator('.player-fullscreen').getByRole('button', { name: /queue/i }).first().click()
  }
  await page.getByRole('button', { name: 'Add Vibe Songs' }).click()
  await expect.poll(async () => (await queue(page)).filter((song) => song._userAdded).length).toBeGreaterThan(3)
  const added = (await queue(page)).filter((song) => song._userAdded)
  expect(added[0].name).toBe('Distant Rivers')
  const times = added.map((song) => Number(song._queueUid?.split('-').at(-2)))
  expect(times).toEqual([...times].sort((a, b) => a - b))
  expect((await queue(page))[added.length].name).toBe('Golden Rivers')
})
