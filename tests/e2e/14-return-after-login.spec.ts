import { expect, signIn, test } from './harness'

for (const path of ['/library', '/playlist/x', '/album/5001', '/profile?tab=stats']) {
  test(`signing in goes back to ${path}`, async ({ page }) => {
    await signIn(page, 'ann@example.com', path)
    await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(path)
  })
}

test('the page survives signing up and a look at the verification page', async ({ page }) => {
  await page.goto('/library')
  await page.getByRole('link', { name: 'Verify email' }).click()
  await page.getByRole('link', { name: 'Back to sign in' }).click()
  await page.getByRole('button', { name: 'Sign Up' }).click()
  await page.getByPlaceholder('Your name').fill('Ann')
  await page.getByPlaceholder('Email address').fill('ann@example.com')
  await page.getByPlaceholder('Password').fill('Correct-Horse-9')
  await page.getByRole('button', { name: 'Create Account' }).click()
  await expect(page).toHaveURL(/\/library$/)
})

for (const from of ['//evil.example', '/\\evil.example', '/%09/evil.example', 'https://evil.example', '/login?from=/login']) {
  test(`?from=${from} goes to the home page`, async ({ page }) => {
    await signIn(page, 'ann@example.com', `/login?from=${from}`)
    await expect(page).toHaveURL('/')
  })
}

test('the server also sends signed-in visitors to this site only', async ({ page, request }) => {
  await signIn(page)
  const cookie = 'hearttune-session=1'
  const location = async (from: string) =>
    new URL(
      (await request.get(`/login?from=${encodeURIComponent(from)}`, { maxRedirects: 0, headers: { cookie } })).headers().location,
      page.url()
    ).href
  const { origin } = new URL(page.url())
  expect(await location('/library')).toBe(`${origin}/library`)
  expect(await location('//evil.example')).toBe(`${origin}/`)
  expect(await location('/\t/evil.example')).toBe(`${origin}/`)
})
