import { expect, openAlbum, screen, signIn, test } from './harness'

test('an album has one Share button, and an artist has no dead Follow button', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  await signIn(page)
  await openAlbum(page)
  await expect(screen(page).locator('.album-actions button:has(svg.lucide-share-2)')).toHaveCount(1)

  await page.goto('/artist/455663')
  await expect(screen(page).getByRole('heading', { name: 'Anirudh Ravichander', level: 1 }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /follow/i })).toHaveCount(0)
  await page.getByRole('button', { name: 'Share artist' }).click()
  await expect(page.getByText('Link copied to clipboard!')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('/artist/455663')
  expect(dialogs).toEqual([])
})
