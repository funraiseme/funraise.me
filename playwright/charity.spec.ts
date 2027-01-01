import { text } from 'node:stream/consumers'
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
  const name = `+Coast, "club" ${crypto.randomUUID()}`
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
  const title = `Open the boardwalk ${crypto.randomUUID()}`
  const publish = await page.request.post('/api/v1/posts', {
    data: {
      title,
      type: 'petition',
      body: 'Publish the public access hours.',
      topicId: '019d1100-0000-7000-8000-000000000008',
      charityIds: [id, '019d1100-0000-7000-8000-000000000002'],
    },
  })
  expect(publish.status()).toBe(201)
  const petition = await publish.json()
  await navigateTo(page, `/accounting?id=${petition.id}`)
  const ready = page.waitForEvent('download')
  await page.getByTestId('petition-csv').click()
  const csv = await text(await (await ready).createReadStream())
  expect(csv).toContain(`,"'+Coast, ""club"" `)
  expect(csv).not.toContain(evidence)
  const card = await page.request.post('/api/v1/payments/cards', {
    data: { nonce: 'fake-expiring-nonce' },
  })
  expect(card.ok()).toBe(true)
  await navigateTo(page, '/notifications?lang=es')
  await page.getByRole('link', { name: /Comprueba el vencimiento/ }).click()
  await expect(page.getByText(/Tu tarjeta predeterminada está por vencer/)).toBeVisible()
  await navigateTo(admin, '/admin?tab=charity')
  await application.getByRole('button', { name: 'Revoke verification' }).click()
  await expect(application).toHaveCount(0)
  await navigateTo(admin, '/admin?tab=petitions')
  const item = admin.getByTestId('staff-petition').filter({ hasText: title })
  await expect(item).toContainText('Collection blocked until verification is restored')
  const detail = `/posts/${petition.id}`
  await navigateTo(page, `${detail}?lang=es`)
  const beneficiary = page.getByRole('radio', { name })
  await expect(beneficiary).toBeDisabled()
  await expect(page.getByText(/Verificación retirada/)).toBeVisible()
  await expect(page.getByRole('radio', { name: /Evergreen Trails/ })).toBeEnabled()
  await navigateTo(page, path)
  await expect(page.getByTestId('application-open')).toBeVisible()
  await expect(page.getByText(/Coast Club Foundation/)).toHaveCount(0)
  await submit()
  await application.getByTestId('charity-decision').selectOption('approve')
  await application.getByTestId('review-charity').click()
  const revoke = application.getByRole('button', { name: 'Revoke verification' })
  await expect(revoke).toBeVisible()
  await navigateTo(page, detail)
  await beneficiary.check()
  await page.getByTestId('pledge-amount').fill('5.12')
  await page.getByTestId('pledge-confirm').click()
  await expect(page.getByText(/Your test pledge/)).toContainText('$5.12')
  const replacement = await page.request.post('/api/v1/payments/cards', {
    data: { nonce: 'fake-valid-nonce' },
  })
  expect(replacement.ok()).toBe(true)
  const unsolicited = new Set<string>()
  page.on('request', request => {
    const { pathname, searchParams } = new URL(request.url())
    if (
      pathname === detail ||
      (pathname === '/accounting' && searchParams.get('id') === petition.id)
    )
      unsolicited.add(pathname)
  })
  await navigateTo(page, '/account')
  await expect(page.getByTestId('change-pledge-card')).toBeVisible()
  await expect(page.getByText(/Your default card is expiring/)).toHaveCount(0)
  await expect(page.getByText(/Check the expiry of the card for this pledge/)).toBeVisible()
  await revoke.click()
  await expect(application).toHaveCount(0)
  await navigateTo(page, '/account')
  await expect(page.getByText(/Verification withdrawn/)).toBeVisible()
  await expect(page.getByTestId('change-pledge-card')).toHaveCount(0)
  await expect(page.getByTestId('cancel-pledge')).toBeVisible()
  await page.getByTestId('edit-pledge').click()
  await page.getByTestId('pledge-destination').selectOption({ label: 'Evergreen Trails' })
  await expect(page.getByTestId('review-pledge-edit')).toBeEnabled()
  expect([...unsolicited]).toStrictEqual([])
})
