import { expect, type Page } from '@playwright/test'
export async function signIn(page: Page, email: string) {
  const start = await page.request.post('/api/v1/auth/challenges', {
    data: { email, name: 'Morgan', locale: 'en' },
  })
  expect(start.ok()).toBe(true)
  const challenge = await start.json()
  const result = await page.request.post('/api/v1/auth/sessions', {
    data: { challengeId: challenge.challengeId, code: challenge.previewCode },
  })
  expect(result.ok()).toBe(true)
}
