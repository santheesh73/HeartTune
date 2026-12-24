import type { Page } from '@playwright/test'
import { expect, openAlbum, signIn, test } from './harness'

const downloads = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ id: string; song: string; art: boolean }[]>((resolve, reject) => {
        const open = indexedDB.open('hearttune-downloads')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const store = open.result.transaction([...open.result.objectStoreNames])
          const songs = store.objectStore('songs').getAll()
          const art = store.objectStore('artwork').getAllKeys()
          store.oncomplete = () =>
            resolve(songs.result.map((entry) => ({ id: entry.id, song: entry.song.name, art: art.result.includes(`song:${entry.id}`) })))
        }
      })
  )

const openDownloads = (page: Page) => page.locator('a[href="/downloads"]:visible').first().click()

test('a downloaded album shows up at once, with its artwork, and failures are counted', async ({ page, audio }) => {
  await signIn(page)
  await openAlbum(page)
  audio.fails = (url) => /s5001n[25]_/.test(url)
  await page.getByRole('button', { name: 'Download Album' }).click()
  await expect(page.getByText("2 of 10 songs couldn't be downloaded. Try again later.")).toBeVisible({ timeout: 30_000 })

  // No reload.
  await openDownloads(page)
  await expect(page.locator('.main-content .song-row:visible')).toHaveCount(8)
  const saved = await downloads(page)
  expect(saved).toHaveLength(8)
  expect(saved.every((entry) => entry.art)).toBe(true)

  // The second try only asks for the two that are missing.
  audio.fails = () => false
  audio.requests.length = 0
  await page.goBack()
  await page.getByRole('button', { name: 'Download Album' }).click()
  await expect(page.getByText('Downloaded 2 songs')).toBeVisible({ timeout: 20_000 })
  expect(audio.requests).toHaveLength(2)
})

test('a playlist download goes on after a song that fails', async ({ page, audio }) => {
  await signIn(page)
  // Any playlist of the catalogue has 50 songs here. Only two of them can be downloaded.
  audio.fails = (url) => !/s5001n[12]_/.test(url)
  await page.goto('/playlist/9001')
  await page.getByRole('button', { name: 'Download playlist' }).click()
  await expect(page.getByText("48 of 50 songs couldn't be downloaded. Try again later.")).toBeVisible({ timeout: 20_000 })
  expect((await downloads(page)).map((entry) => entry.song).sort()).toEqual(['Broken Rivers', 'Golden Rivers'])
})
