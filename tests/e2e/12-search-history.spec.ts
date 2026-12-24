import type { Page } from '@playwright/test'
import { expect, expectPlaying, isMobile, signIn, test } from './harness'

const box = (page: Page) => page.getByPlaceholder('What do you want to listen to?')
const result = (page: Page, title: string) => page.locator('.search-hero-songs .song-row', { hasText: title }).first()

const saved = (page: Page) =>
  page.evaluate(() => {
    const read = (key: string) => {
      const value = JSON.parse(localStorage.getItem(`${key}:local-ann-example-com`) || '[]')
      return Array.isArray(value) ? value : value.data || value.value || []
    }
    return {
      history: read('hearttune-search-history').map((entry: { query: string }) => entry.query),
      recent: read('hearttune_recent_searches').map((entry: { title: string }) => entry.title),
    }
  })

test('typing shows live results but saves nothing', async ({ page }) => {
  await signIn(page)
  await page.goto('/search')
  const calls: string[] = []
  page.on('request', (request) => {
    // Other parts of the page load their own songs. These are the ones for the typed text.
    const typed = decodeURIComponent(decodeURIComponent(request.url())).match(/\/api\/.*[?&]q(?:uery)?=([^&]+)/)?.[1]
    if (typed && 'anirudh ravichander'.startsWith(typed)) calls.push(typed)
  })
  await box(page).pressSequentially('anirudh ravichander', { delay: 250 })
  await expect(page.locator('.search-hero-songs .song-row').first()).toBeVisible()
  await page.waitForTimeout(600)
  expect(await saved(page)).toEqual({ history: [], recent: [] })
  // One for the results and one for the suggestions.
  expect(calls).toEqual(['anirudh ravichander', 'anirudh ravichander'])
})

test('a new letter cancels the search before it', async ({ page }) => {
  await signIn(page)
  await page.goto('/search')
  const cancelled: string[] = []
  page.on('requestfailed', (request) => cancelled.push(new URL(request.url()).searchParams.get('q') || ''))
  await page.route('**/api/search?**', async (route) => {
    if (new URL(route.request().url()).searchParams.get('q') === 'golden') await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue().catch(() => {})
  })
  await box(page).fill('golden')
  await page.waitForTimeout(600)
  await box(page).fill('golden mirrors')
  await expect(result(page, 'Golden Mirrors')).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(result(page, 'Golden Mirrors')).toBeVisible()
  expect(cancelled).toContain('golden')
})

test('a search is saved when it is submitted, picked or opened', async ({ page }) => {
  await signIn(page)
  await page.goto('/search')

  await box(page).fill('golden rivers')
  await box(page).press('Enter')
  await expect.poll(() => saved(page)).toEqual({ history: ['golden rivers'], recent: ['Golden Rivers'] })

  await box(page).fill('broken mir')
  await page.locator('.suggestion-item', { hasText: 'Broken Mirrors' }).first().click()
  await expect.poll(async () => (await saved(page)).history).toEqual(['Broken Mirrors', 'golden rivers'])
  expect((await saved(page)).recent[0]).toBe('Broken Mirrors')

  await box(page).fill('endless wind')
  await box(page).press('Escape')
  await result(page, 'Endless Windows').click()
  await expectPlaying(page, 'Endless Windows')
  expect((await saved(page)).history[0]).toBe('endless wind')
  expect((await saved(page)).recent[0]).toBe('Endless Windows')

  await box(page).fill('neon harbour')
  await box(page).press('Escape')
  await page.locator('.search-section .album-card', { hasText: 'Neon Harbour' }).first().click()
  await expect(page).toHaveURL(/\/album\/5002/)
  expect((await saved(page)).history[0]).toBe('neon harbour')
  expect((await saved(page)).recent).toHaveLength(4)
})

test('another language searches for the typed text, not the one submitted before', async ({ page }) => {
  test.skip(isMobile(page), 'phones choose the language elsewhere')
  await signIn(page)
  await page.goto('/search')
  await box(page).fill('golden rivers')
  await box(page).press('Enter')
  await expect(page).toHaveURL(/q=golden/)
  await box(page).fill('endless wind')
  await expect(result(page, 'Endless Windows')).toBeVisible()
  const searched = page.waitForRequest((request) => /\/api\/search\?q=endless%20wind&language=tamil/.test(request.url()))
  await page.getByRole('combobox', { name: 'Select language' }).selectOption('tamil')
  await searched
  await expect(box(page)).toHaveValue('endless wind')
})
