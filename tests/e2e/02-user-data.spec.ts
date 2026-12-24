import type { Page } from '@playwright/test'
import { audioState, expect, expectPlaying, nowPlaying, openAlbum, row, signIn, test } from './harness'

async function logOut(page: Page) {
  await page.goto('/profile')
  await page.getByRole('button', { name: 'Log out' }).click()
  await page.waitForURL(/\/login/)
}

/** The same browser, without a reload, so that anything left in memory would show too. */
async function signInHere(page: Page, email: string) {
  await page.getByPlaceholder('Email address').fill(email)
  await page.getByPlaceholder('Password').fill('Correct-Horse-9')
  await page.getByRole('button', { name: 'Sign In' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))
}

test("the next user on a device sees nothing of the last one's", async ({ page }) => {
  test.setTimeout(90_000)
  await signIn(page, 'ann@example.com')
  await openAlbum(page)
  await row(page, 'Broken Rivers').click()
  await expectPlaying(page, 'Broken Rivers')

  await page.goto('/search')
  await page.getByRole('combobox').first().fill('golden')
  await page.getByRole('combobox').first().press('Enter')
  await expect(page.locator('.recent-search-item')).not.toHaveCount(0)
  const annsRecents = await page.locator('.recent-search-item strong').allTextContents()

  await logOut(page)
  expect(await audioState(page).catch(() => ({ paused: true }))).toMatchObject({ paused: true })

  await signInHere(page, 'ben@example.com')
  await expect(page.getByText('Discover music that moves your heart')).toBeVisible()
  await expect(nowPlaying(page)).toHaveCount(0)
  await expect(page.getByText('Continue Listening')).toHaveCount(0)
  for (const reload of [false, true]) {
    if (reload) await page.reload()
    await page.goto('/search')
    await expect(page.getByText('Search for your favorite music')).toBeVisible()
    await expect(page.locator('.recent-search-item')).toHaveCount(0)
    await expect(nowPlaying(page)).toHaveCount(0)
  }
  await page.goto('/top-picks')
  await expect(page.getByRole('heading', { name: 'Recently Played' })).toHaveCount(0)

  // Only entries filed under Ann's own id, and the list of device accounts, may still name her songs.
  const leaks = await page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key, value]) => value.includes('Broken Rivers') && !key.includes('local-ann'))
      .filter(([key]) => /queue_state|recent_searches|recently-played|liked|query-cache/.test(key))
      .map(([key]) => key)
  )
  expect(leaks).toEqual([])

  await logOut(page)
  await signInHere(page, 'ann@example.com')
  await expect(nowPlaying(page)).toContainText('Broken Rivers')
  await page.goto('/search')
  await expect(page.locator('.recent-search-item strong').first()).toHaveText(annsRecents[0])
})

test('data saved without an owner is deleted at startup', async ({ page }) => {
  await page.addInitScript(() => {
    const song = { id: 's5001n3', name: 'Somebody Else', image: [], artists: { primary: [] }, downloadUrl: [] }
    localStorage.setItem('hearttune_queue_state', JSON.stringify({ currentSong: song, queue: [song], queueIndex: 0 }))
    localStorage.setItem('hearttune_recent_searches', JSON.stringify(['somebody elses search']))
    localStorage.setItem('hearttune-recently-played:last', JSON.stringify([{ id: 'x', played_at: '2026-01-01', song }]))
    localStorage.setItem('hearttune-liked-songs:last', JSON.stringify([song]))
  })
  await signIn(page)
  await page.goto('/liked')
  await expect(page.getByText('Songs you like will appear')).toBeVisible()
  await expect(page.getByText('Somebody Else')).toHaveCount(0)
  await page.goto('/search')
  await expect(page.getByText('somebody elses search')).toHaveCount(0)
  await expect
    .poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => /:last$|^hearttune_queue_state$|^hearttune_recent_searches$/.test(key))))
    .toEqual([])
})
