import { expect, test, type Page } from '@playwright/test'

async function login(page: Page, email: string) {
  await page.goto('/account')
  await page.getByTestId('login-name').fill('Sam')
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('start-over')).toBeVisible()
  await page.getByTestId('login-code').fill(await page.getByTestId('test-code').innerText())
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('sign-out')).toBeVisible()
}

test('only authorized staff approve evidence and an admin collects each beneficiary separately', async ({ page }) => {
  await login(page, crypto.randomUUID() + '@example.test')
  await expect(page.getByTestId('save-card')).toHaveCount(0)
  await page.getByTestId('test-card').click()
  await expect(page.getByTestId('card-saved')).toBeVisible()
  const title = 'Keep parks open ' + crypto.randomUUID()
  const charityIds = ['019d1100-0000-7000-8000-000000000002', '019d1100-0000-7000-8000-000000000003']
  const publish = await page.request.post('/api/v1/posts', { data: {
    title, type: 'petition', body: 'Publish the extended park hours.',
    topicId: '019d1100-0000-7000-8000-000000000008', charityIds,
  } })
  expect(publish.status()).toBe(201)
  const { id } = await publish.json()
  async function pledgeTo(index: number) {
    const charityId = charityIds[index]
    const pledge = await page.request.post('/api/v1/petitions/' + id + '/pledges', { data: { charityId, usdCents: 1000 + index } })
    expect(pledge.status()).toBe(201)
  }
  await pledgeTo(0)
  await pledgeTo(1)
  const report = await page.request.post('/api/v1/reports', { data: { postId: id, reason: 'Please remove private information' } })
  expect(report.status()).toBe(201)
  const forbidden = await page.request.post('/api/v1/admin/petitions/' + id + '/completion', { data: { evidence: 'hours' } })
  expect(forbidden.status()).toBe(403)
  await page.getByTestId('sign-out').click()
  await expect(page.getByTestId('login-name')).toBeVisible()
  await login(page, 'admin@example.test')
  await page.getByTestId('staff').click()
  await expect(page).toHaveURL('/admin')
  const petition = page.getByTestId('staff-petition').filter({ hasText: title })
  await petition.getByTestId('evidence').fill('The park website now lists extended hours.')
  await petition.getByTestId('apply-change').click()
  await petition.getByTestId('confirm-collection').check()
  await petition.getByTestId('apply-change').click()
  await expect(petition).toContainText('Collection requested')
  await expect.poll(async () => {
    const response = await page.request.get('/api/v1/payments/accounting/' + id)
    const { accounting } = await response.json()
    return accounting.charities.map((row: { settledCents: string }) => row.settledCents).sort()
  }).toEqual(['1000', '1001'])
  await page.getByTestId('admin-tab').filter({ hasText: 'Reports' }).click()
  const reported = page.getByRole('article').filter({ hasText: title })
  await reported.getByTestId('apply-change').filter({ hasText: 'Hide content' }).click()
  await expect(reported).toHaveCount(0)
  const listing = await (await page.request.get('/api/v1/accounting')).json()
  expect(listing.petitions).toContainEqual({ id, title: null, pledgedCents: '2001' })
  expect(BigInt(listing.accounting.settledCents)).toBeGreaterThanOrEqual(2001n)
  await page.getByTestId('admin-tab').filter({ hasText: 'Accounts' }).click()
  await expect(page.getByTestId('user-role').first()).toBeVisible()
  await expect(page.getByTestId('admin-more')).toHaveCount(0)
  await page.getByTestId('admin-tab').filter({ hasText: 'Permissions' }).click()
  await expect(page.getByRole('heading', { name: 'Approve completed petitions' })).toBeVisible()
})
