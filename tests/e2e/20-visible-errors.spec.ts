import { expect, signIn, test } from './harness'

test('errors and warnings reach the console', async ({ page }) => {
  const seen: string[] = []
  page.on('console', (message) => seen.push(message.text()))
  await signIn(page)
  await page.evaluate(() => {
    console.error('Failed to fetch')
    console.warn('API request failed for: /songs')
  })
  await expect.poll(() => seen).toEqual(expect.arrayContaining(['Failed to fetch', 'API request failed for: /songs']))
})
