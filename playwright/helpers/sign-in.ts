import { expect, type Page } from '@playwright/test'
export async function signIn(
  page: Page,
  email = `${crypto.randomUUID()}@example.test`,
  name = 'Morgan',
) {
  const start = await page.request.post('/api/v1/auth/challenges', {
    data: { email, name, locale: 'en' },
  })
  expect(start.status()).toBe(200)
  const challenge = await start.json()
  const result = await page.request.post('/api/v1/auth/sessions', {
    data: { challengeId: challenge.challengeId, code: challenge.previewCode },
  })
  expect(result.status()).toBe(200)
}
