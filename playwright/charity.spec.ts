import { seedRegistryCheck } from './helpers/registry'
import { checkAdminAccessibility } from './helpers/accessibility'
import { signIn as authenticate } from './helpers/sign-in'
import { navigateTo } from './helpers/hydration'
import { test } from './helpers/test'
import { expect } from '@playwright/test'

test('charity applicants can correct a rejection and admins can withdraw approval', async ({
  page: admin,
  staffPage: page,
}) => {
  const applicant = `${crypto.randomUUID()}@example.test`
  const name = `Coast club ${crypto.randomUUID()}`
  const evidence = 'Private supporting reference'
  await authenticate(page, applicant)
  const created = await page.request.post('/api/v1/topics', { data: { name, type: 'charity' } })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  const path = `/topics/${id}`
  await authenticate(admin, 'admin@example.test')

  await test.step('Check accessibility of charity, payments and audit tabs', () =>
    checkAdminAccessibility(admin))

  async function submit() {
    await page.getByTestId('application-open').click()
    await page.getByTestId('legal-name').fill('Coast Club Foundation')
    await page.getByTestId('ein').fill('57-1234567')
    await page.getByTestId('website').fill('https://coast.example.test/')
    await page.getByTestId('application-evidence').fill(evidence)
    await page.getByTestId('application-submit').click()
    await expect(page.getByText('Application under review.')).toBeVisible()
    await navigateTo(admin, '/admin?tab=charity')
  }
  await navigateTo(page, path)
  await submit()
  const application = admin.getByRole('article').filter({ hasText: name })
  await expect(application).toContainText(evidence)
  await expect(application).toContainText('IRS Publication 78 check pending')
  await application.getByTestId('charity-decision').selectOption('reject')
  await application.getByTestId('charity-reason').fill('Confirm the registered name.')
  await application.getByTestId('review-charity').click()
  await expect(application).toHaveCount(0)
  await navigateTo(page, path)
  await expect(page.getByText(/Confirm the registered name/)).toBeVisible()
  await submit()
  await seedRegistryCheck(id, false)
  await navigateTo(admin, '/admin?tab=charity')
  await expect(application).toContainText('EIN listed · Test Registry Name · PC')
  await expect(application.getByTestId('registry-source')).toHaveAttribute(
    'href',
    'https://www.irs.gov/charities-non-profits/search-for-tax-exempt-organizations',
  )
  await application.getByTestId('registry-digest').click()
  await expect(application.getByText(/SHA-256 b{64}/)).toBeVisible()
  await application.getByTestId('charity-decision').selectOption('approve')
  await application.getByTestId('review-charity').click()
  await expect(application.getByRole('button', { name: 'Revoke verification' })).toBeVisible()
  await seedRegistryCheck(id, true)
  await navigateTo(admin, '/admin?tab=charity')
  await expect(application).toContainText('Stale data. Check current status.')
  await expect(application).not.toContainText('EIN listed')
  await application.getByTestId('eligibility-confirm').check()
  const renewed = admin.waitForResponse(
    response =>
      response.url().includes('/admin/eligibility/') && response.request().method() === 'POST',
  )
  await application.getByRole('button', { name: 'Renew verification' }).click()
  expect((await renewed).status()).toBe(200)
  await admin.getByTestId('eligibility-filter').click()
  await expect(admin.getByTestId('eligibility-filter')).toHaveText('Show all')
  await expect(application).toHaveCount(0)
  await navigateTo(page, `${path}?lang=es`)
  await expect(page.getByText('Coast Club Foundation · EIN 57-1234567')).toBeVisible()
  await expect(page.getByText('Aprobada por la plataforma para nuevas peticiones.')).toBeVisible()
  await expect(page.getByText(/Test Registry Name/)).toHaveCount(0)
  await expect(page.getByText(evidence)).toHaveCount(0)
  await navigateTo(admin, '/admin?tab=charity')
  await application.getByRole('button', { name: 'Revoke verification' }).click()
  await expect(application).toHaveCount(0)
  await navigateTo(page, path)
  await expect(page.getByTestId('application-open')).toBeVisible()
  await expect(page.getByText(/Coast Club Foundation/)).toHaveCount(0)
})
