import type { Page } from '@playwright/test'
import { expect, openAlbum, row, signIn, test } from './harness'

async function viewArtist(page: Page, title: string) {
  await row(page, title).getByRole('button', { name: `More options for ${title}` }).locator('visible=true').click()
  await page.getByRole('button', { name: 'View artist' }).click()
}

async function expectArtist(page: Page, id: string, name: string) {
  await expect(page).toHaveURL(new RegExp(`/artist/${id}$`))
  await expect(page.locator('.artist-hero h1')).toHaveText(name)
  await expect(page.locator('.artist-page .song-row').first()).toBeVisible()
}

test('"View artist" opens the right artist from an album and from search', async ({ page }) => {
  await signIn(page)
  await openAlbum(page, '5002')
  await viewArtist(page, 'Golden Windows')
  await expectArtist(page, '459320', 'Arijit Singh')

  await page.goto('/search?q=Hidden+Mirrors')
  await viewArtist(page, 'Hidden Mirrors')
  await expectArtist(page, '455130', 'Shreya Ghoshal')
})

test('"View artist" works for a song saved with a made-up artist id', async ({ page }) => {
  await signIn(page)
  await page.evaluate(() => {
    const saved = (id: string, name: string, artist: string) => ({
      id,
      name,
      type: 'song',
      duration: 30,
      language: 'tamil',
      album: { id: '5004', name: 'Copper Sky' },
      artists: { primary: [{ id: 'artist-0', name: artist }], all: [] },
      image: [{ quality: '150x150', url: 'https://c.saavncdn.com/5004/cover-150x150.jpg' }],
      downloadUrl: [],
    })
    localStorage.setItem(
      'hearttune-liked-songs:local-ann-example-com',
      // The second one is no longer in the catalogue, so only its artist's name can help.
      JSON.stringify([saved('s5004n0', 'Quiet Gardens', 'A.R. Rahman'), saved('gone', 'Withdrawn Song', 'Sid Sriram')])
    )
  })
  await page.goto('/liked')
  await viewArtist(page, 'Quiet Gardens')
  await expectArtist(page, '456269', 'A.R. Rahman')

  await page.goto('/liked')
  await viewArtist(page, 'Withdrawn Song')
  await expectArtist(page, '672010', 'Sid Sriram')
})

test('an artist nobody knows gets "Artist not found"', async ({ page }) => {
  await signIn(page)
  for (const id of ['artist-0', '99999999', 'zzz%20nobody']) {
    await page.goto(`/artist/${id}`)
    await expect(page.getByRole('heading', { name: 'Artist not found' })).toBeVisible()
    await expect(page.locator('.artist-hero')).toHaveCount(0)
  }
  await page.goto('/artist/Sid%20Sriram')
  await expect(page.locator('.artist-hero h1')).toHaveText('Sid Sriram')
})

test("an artist's songs and albums come from that artist", async ({ request }) => {
  const get = async (path: string) =>
    (await (await request.get(`/api/saavn-fallback?path=${encodeURIComponent(path)}`)).json()).data
  const songs = await get('/artists/455130/songs?page=1&limit=5')
  expect(songs.songs.map((song: { name: string }) => song.name)[0]).toBe('Quiet Mirrors')
  expect(songs.songs[1].artists.primary).toEqual([
    { id: '455130', name: 'Shreya Ghoshal' },
    { id: '456269', name: 'A.R. Rahman' },
  ])
  const albums = await get('/artists/455130/albums?page=1&limit=5')
  expect(albums.albums[0]).toMatchObject({ id: '5003', artists: { primary: [{ id: '455130', name: 'Shreya Ghoshal' }] } })
  const found = await get('/search/albums?query=Paper')
  expect(found.results[0].artists.primary[0].id).toBe('455130')
})
