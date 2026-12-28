import { expect, test, type Page } from '@playwright/test'

async function authenticate(page: Page, email: string) {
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

test('charity applicants can correct a rejection and admins can withdraw approval', async ({ page, browser }) => {
  const applicant = crypto.randomUUID() + '@example.test'
  const name = 'Coast club ' + crypto.randomUUID()
  const evidence = 'Private supporting reference'
  await authenticate(page, applicant)
  const created = await page.request.post('/api/v1/topics', { data: { name, type: 'charity' } })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  const path = '/topics/' + id
  const admin = await browser.newPage()
  await authenticate(admin, 'admin@example.test')
  async function submit() {
    await page.getByTestId('application-open').click()
    await page.getByTestId('legal-name').fill('Coast Club Foundation')
    await page.getByTestId('ein').fill('57-1234567')
    await page.getByTestId('website').fill('https://coast.example.test/')
    await page.getByTestId('application-evidence').fill(evidence)
    await page.getByTestId('application-submit').click()
    await expect(page.getByText('Application under review.')).toBeVisible()
    await admin.goto('/admin?tab=charity')
  }
  await page.goto(path)
  await submit()
  const application = admin.getByRole('article').filter({ hasText: name })
  await expect(application).toContainText(evidence)
  await application.getByTestId('charity-decision').selectOption('reject')
  await application.getByTestId('charity-reason').fill('Confirm the registered name.')
  await application.getByTestId('review-charity').click()
  await expect(application).toHaveCount(0)
  await page.goto(path)
  await expect(page.getByText(/Confirm the registered name/)).toBeVisible()
  await submit()
  await application.getByTestId('charity-decision').selectOption('approve')
  await application.getByTestId('review-charity').click()
  await expect(application.getByTestId('apply-change')).toHaveText('Revoke verification')
  await page.goto(path + '?lang=es')
  await expect(page.getByText('Coast Club Foundation · EIN 57-1234567')).toBeVisible()
  await expect(page.getByText('Aprobada por la plataforma para nuevas peticiones.')).toBeVisible()
  await expect(page.getByText(evidence)).toHaveCount(0)
  await admin.goto('/admin?tab=charity')
  await application.getByTestId('apply-change').click()
  await expect(application).toHaveCount(0)
  await page.goto(path)
  await expect(page.getByTestId('application-open')).toBeVisible()
  await expect(page.getByText(/Coast Club Foundation/)).toHaveCount(0)
  await admin.close()
})
