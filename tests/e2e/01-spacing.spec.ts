import { expect, openAlbum, row, signIn, test } from './harness'

test('Tailwind spacing classes take effect', async ({ page }) => {
  await signIn(page)
  await page.goto('/settings')
  await expect(page.locator('.p-6:visible').first()).toHaveCSS('padding-left', '24px')

  // Every element that asks for padding or margin with a plain utility must get some.
  const dead = await page.locator('.main-content .page:visible').evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('[class]')].filter((element) => {
      if (!element.offsetParent) return false
      const sides = { p: 'padding-top', px: 'padding-left', py: 'padding-top', mb: 'margin-bottom', mt: 'margin-top' } as const
      return Object.entries(sides).some(
        ([prefix, property]) =>
          new RegExp(`(^|\\s)${prefix}-[1-9]`).test(element.getAttribute('class') || '') &&
          getComputedStyle(element).getPropertyValue(property) === '0px'
      )
    }).map((element) => element.className)
  )
  expect(dead).toEqual([])
})

const PAGES = ['/', '/search?q=golden', '/library', '/liked', '/downloads', '/top-picks', '/album/5001', '/artist/455663', '/import', '/profile', '/settings']

test('no page scrolls sideways', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page)
  await openAlbum(page)
  await row(page, 'Golden Rivers').click()

  for (const path of PAGES) {
    await page.goto(path)
    await expect(page.locator('.main-content .page:visible').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    const overflow = await page.evaluate(() => {
      const main = document.querySelector('.main-content') as HTMLElement
      return Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth)
    })
    expect(overflow, `sideways overflow on ${path}`).toBeLessThanOrEqual(0)
  }
})

test('the last song of a list is not covered by the bottom bars', async ({ page }) => {
  await signIn(page)
  await openAlbum(page)
  const last = page.locator('.album-page .song-row').last()
  await last.click()
  await expect(page.locator('.player-bar')).toBeVisible()
  await page.locator('.main-content').evaluate((main) => main.scrollTo(0, main.scrollHeight))
  const covered = await last.evaluate((element) => {
    const { left, bottom } = element.getBoundingClientRect()
    return !element.contains(document.elementFromPoint(left + 60, bottom - 4))
  })
  expect(covered).toBe(false)
})
