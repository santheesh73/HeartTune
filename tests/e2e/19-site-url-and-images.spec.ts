import { expect, openAlbum, signIn, test } from './harness'

test('no page points to a site that is not ours', async ({ request }) => {
  const [robots, sitemap, home] = await Promise.all(
    ['/robots.txt', '/sitemap.xml', '/login'].map(async (path) => (await request.get(path)).text())
  )
  expect(robots).toMatch(/Sitemap: http:\/\/localhost:\d+\/sitemap\.xml/)
  expect(sitemap).toMatch(/<loc>http:\/\/localhost:\d+\/<\/loc>/)
  for (const text of [robots, sitemap, home]) expect(text).not.toContain('hearttune.vercel.app')
})

test('the image service refuses every other host, and plain HTTP', async ({ request }) => {
  for (const url of [
    'https://evil.example/a.png',
    'https://saavncdn.com.evil.example/a.png',
    'http://c.saavncdn.com/001/cover-500x500.jpg',
  ]) {
    const response = await request.get(`/_next/image?url=${encodeURIComponent(url)}&w=256&q=75`)
    expect(response.status()).toBe(400)
    expect(await response.text()).toContain('"url" parameter is not allowed')
  }
})

test('all artwork still loads', async ({ page }) => {
  await signIn(page)
  const broken = () =>
    page.locator('img:visible').evaluateAll((images) =>
      (images as HTMLImageElement[])
        .filter((image) => {
          const { top, left } = image.getBoundingClientRect()
          const inView = top < innerHeight && left < innerWidth
          return inView && (!image.complete || !image.naturalWidth || image.src.includes('default-album'))
        })
        .map((image) => image.src)
    )
  await expect(page.locator('.main-content .song-card img').first()).toBeVisible()
  await expect.poll(broken).toEqual([])
  await openAlbum(page)
  await expect.poll(broken).toEqual([])
  await page.goto('/artist/455663')
  await expect(page.locator('.main-content .song-row img').first()).toBeVisible()
  await expect.poll(broken).toEqual([])
})
