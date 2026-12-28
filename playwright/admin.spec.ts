import { seedClearedDispute } from './helpers/dispute'
import { navigateTo, reloadPage } from './helpers/hydration'
import { test } from './helpers/test'
import { expect, type Page } from '@playwright/test'

async function login(page: Page, email: string) {
  await navigateTo(page, '/account')
  await page.getByTestId('login-name').fill('Sam')
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('start-over')).toBeVisible()
  await page.getByTestId('login-code').fill(await page.getByTestId('test-code').innerText())
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('sign-out')).toBeVisible()
}

test('only authorized staff approve evidence and an admin collects each beneficiary separately', async ({
  page: donor,
  staffPage: page,
}) => {
  const supporter = `${crypto.randomUUID()}@example.test`
  await login(donor, supporter)
  await expect(donor.getByTestId('save-card')).toHaveCount(0)
  await donor.getByTestId('test-card').click()
  await expect(donor.getByTestId('card-saved')).toBeVisible()
  const title = `Keep parks open ${crypto.randomUUID()}`
  const charityIds = [
    '019d1100-0000-7000-8000-000000000002',
    '019d1100-0000-7000-8000-000000000003',
  ]
  const publish = await donor.request.post('/api/v1/posts', {
    data: {
      title,
      type: 'petition',
      body: 'Publish the extended park hours.',
      topicId: '019d1100-0000-7000-8000-000000000008',
      charityIds,
    },
  })
  expect(publish.status()).toBe(201)
  const { id } = await publish.json()
  async function pledgeTo(index: number) {
    const charityId = charityIds[index]
    const pledge = await donor.request.post(`/api/v1/petitions/${id}/pledges`, {
      data: { charityId, usdCents: 1000 + index },
    })
    expect(pledge.status()).toBe(201)
  }
  await pledgeTo(0)
  await pledgeTo(1)
  const report = await donor.request.post('/api/v1/reports', {
    data: { postId: id, reason: 'Please remove private information' },
  })
  expect(report.status()).toBe(201)
  const forbidden = await donor.request.post(`/api/v1/admin/petitions/${id}/completion`, {
    data: { evidence: 'hours' },
  })
  expect(forbidden.status()).toBe(403)
  await login(page, 'admin@example.test')
  await page.getByTestId('staff').click()
  await expect(page).toHaveURL('/admin')
  const petition = page.getByTestId('staff-petition').filter({ hasText: title })
  await petition.getByTestId('evidence').fill('The park website now lists extended hours.')
  await petition.getByTestId('apply-change').click()
  await petition.getByTestId('confirm-collection').check()
  await petition.getByTestId('apply-change').click()
  await expect(petition).toContainText('Collection requested')
  await expect
    .poll(async () => {
      const response = await page.request.get(`/api/v1/payments/accounting/${id}`)
      const { accounting }: { accounting: { charities: { settledCents: string }[] } } =
        await response.json()
      return accounting.charities
        .map(row => row.settledCents)
        .toSorted((a, b) => a.localeCompare(b))
    })
    .toStrictEqual(['1000', '1001'])
  await seedClearedDispute(id, charityIds[1])
  await page.getByTestId('admin-tab').filter({ hasText: 'Payments' }).click()
  async function selectFilter(label: string) {
    const tab = page.getByTestId('payment-filter').filter({ hasText: label })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-current', 'page')
  }
  await selectFilter('Review queue')
  await selectFilter('Disputes')
  const dispute = page.getByRole('article').filter({
    has: page.locator(`a[href="/accounting?id=${id}"]`),
  })
  await expect(dispute.getByTestId('grant-amount')).toHaveCount(0)
  await dispute.getByTestId('dispute-verification').fill('case-draft')
  await dispute.getByTestId('dispute-request').click()
  await expect(dispute.getByTestId('dispute-reference')).toHaveText('case-draft')
  await expect(dispute.getByTestId('dispute-approve')).toHaveCount(0)
  await dispute.getByTestId('dispute-cancel').click()
  await dispute.getByTestId('dispute-verification').fill('case-reviewed')
  await dispute.getByTestId('dispute-request').click()
  await expect(dispute.getByTestId('dispute-reference')).toHaveText('case-reviewed')
  await selectFilter('Settled')
  await expect(page.getByTestId('payment-public').first()).toBeVisible()
  await expect(page.getByTestId('payment-next')).toHaveCount(0)
  const grant = page
    .getByRole('article')
    .filter({ hasText: 'Evergreen Trails' })
    .filter({
      has: page.locator(`a[href="/accounting?id=${id}"]`),
    })
  await grant.getByTestId('grant-amount').fill('2.50')
  await grant.getByTestId('grant-verification').fill('verification-7')
  await grant.getByTestId('grant-request').click()
  await expect(grant.getByTestId('grant-id')).toBeVisible()
  await expect(grant.getByTestId('grant-approve')).toHaveCount(0)
  const grantId = await grant.getByTestId('grant-id').innerText()
  await page.getByTestId('admin-tab').filter({ hasText: 'Reports' }).click()
  const reported = page.getByRole('article').filter({ hasText: title })
  await reported.getByTestId('apply-change').filter({ hasText: 'Hide content' }).click()
  await expect(reported).toHaveCount(0)
  const listing: { petitions: unknown[]; accounting: { settledCents: string } } = await (
    await page.request.get('/api/v1/accounting')
  ).json()
  expect(listing.petitions).toContainEqual({ id, title: null, pledgedCents: '2001' })
  expect(BigInt(listing.accounting.settledCents)).toBeGreaterThanOrEqual(2001n)
  await page.getByTestId('admin-tab').filter({ hasText: 'Accounts' }).click()
  await expect(page.getByTestId('user-role').first()).toBeVisible()
  await expect(page.getByTestId('admin-more')).toHaveCount(0)
  await page.getByTestId('admin-tab').filter({ hasText: 'Permissions' }).click()
  await expect(page.getByRole('heading', { name: 'Approve completed petitions' })).toBeVisible()
  await page.getByTestId('account').click()
  await expect(page.getByTestId('payment-receipt')).toHaveCount(0)
  await page.getByTestId('sign-out').click()
  await expect(page.getByTestId('login-name')).toBeVisible()
  await login(page, 'reviewer@example.test')
  await navigateTo(page, '/admin?tab=payments&state=settled&lang=es')
  const held = page
    .getByRole('article')
    .filter({ hasText: 'Repair Together' })
    .filter({
      has: page.locator(`a[href="/accounting?id=${id}&lang=es"]`),
    })
  await expect(held.getByTestId('dispute-reference')).toHaveText('case-reviewed')
  await held.getByTestId('dispute-approve').click()
  await expect(held.getByTestId('grant-amount')).toBeVisible()
  await expect(held.getByTestId('dispute-reference')).toHaveCount(0)
  const reviewed = page.getByRole('article').filter({ hasText: grantId })
  await reviewed.getByTestId('grant-approve').click()
  await expect(reviewed.getByTestId('grant-approved')).toBeVisible()
  await reviewed.getByTestId('grant-cancel').click()
  await expect(reviewed).toHaveCount(0)
  await reloadPage(donor)
  await expect(donor.getByTestId('payment-receipt')).toHaveCount(2)
  await donor.getByTestId('payment-receipt').first().click()
  await expect(
    donor.getByText('Sandbox payment. This is not a tax receipt.').filter({ visible: true }),
  ).toHaveCount(1)
})
