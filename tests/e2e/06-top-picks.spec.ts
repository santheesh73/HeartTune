import { expect, signIn, test } from './harness'

test('Top Picks loads songs and albums on a first visit', async ({ page }) => {
  await signIn(page)
  await page.goto('/top-picks')
  await expect(page.locator('.top-picks-page .song-card').first()).toBeVisible()
  await expect(page.locator('.top-picks-page .album-card').first()).toBeVisible()
  await expect(page.getByText('Connect once online')).toHaveCount(0)
})

test('Top Picks asks to connect only when the device is offline', async ({ page, context }) => {
  await signIn(page)
  await page.route('**/api/saavn-fallback*', (route) => route.abort())
  await page.goto('/top-picks')
  await expect(page.getByText("Top picks couldn't be loaded")).toBeVisible()
  await expect(page.getByText('Connect once online')).toHaveCount(0)

  await context.setOffline(true)
  await expect(page.getByText('Connect once online to refresh your top picks.')).toBeVisible()
  await context.setOffline(false)
})

test('the Tamil artist albums load on a first visit', async ({ page }) => {
  await signIn(page)
  await page.evaluate(() => localStorage.setItem('hearttune-language', 'tamil'))
  await page.goto('/top-picks')
  const section = page.locator('.top-picks-page section', { hasText: 'Tamil Artist Albums' })
  await expect(section.locator('.album-card').first()).toBeVisible()
})
