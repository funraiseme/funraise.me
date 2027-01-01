import { expect } from '@playwright/test'
import { navigateTo } from './helpers/hydration'
import { publishPledges } from './helpers/publish-pledges'
import { signIn } from './helpers/sign-in'
import { test } from './helpers/test'

test('a new default card only pays the specific decline the donor authorizes', async ({
  page,
  staffPage,
}) => {
  await signIn(page, `${crypto.randomUUID()}@example.test`)
  await signIn(staffPage, 'admin@example.test')
  const card = await page.request.post('/api/v1/payments/cards', {
    data: { nonce: 'fake-processor-declined-visa-nonce' },
  })
  expect(card.ok()).toBe(true)
  const { id } = await publishPledges(page)
  const path = `/api/v1/admin/petitions/${id}`
  expect(
    (
      await staffPage.request.post(`${path}/completion`, { data: { evidence: 'Published hours' } })
    ).ok(),
  ).toBe(true)
  expect((await staffPage.request.post(`${path}/collection`, { data: {} })).ok()).toBe(true)
  async function states() {
    const response = await page.request.get(`/api/v1/payments/accounting/${id}`)
    const {
      accounting,
    }: { accounting: { charities: { declinedCents: string; settledCents: string }[] } } =
      await response.json()
    return accounting.charities.map(({ declinedCents, settledCents }) => [
      declinedCents,
      settledCents,
    ])
  }
  await expect.poll(states).toStrictEqual([
    ['1000', '0'],
    ['1001', '0'],
  ])
  await navigateTo(page, '/account?history=problems')
  await expect(page.getByTestId('replace-decline')).toHaveCount(0)
  await page.getByTestId('replace-card').click()
  await page.getByTestId('test-card').click()
  await expect(page.getByTestId('replace-decline')).toHaveCount(2)
  const pledge = page.getByRole('article').filter({ hasText: 'Evergreen Trails' })
  await pledge.getByTestId('replace-decline').click()
  await expect(pledge.getByTestId('authorize-replacement')).toContainText('$10.00')
  expect(await states()).toStrictEqual([
    ['1000', '0'],
    ['1001', '0'],
  ])
  const confirmation = page
    .getByRole('status')
    .filter({ hasText: 'You authorized another attempt' })
  await expect(confirmation).toHaveCount(0)
  await pledge.getByTestId('authorize-replacement').click()
  await expect(pledge).toHaveCount(0)
  await expect(confirmation).toContainText('$10.00 for Evergreen Trails')
  await expect(confirmation).toContainText('Check My pledges for the result.')
  await expect.poll(states).toStrictEqual([
    ['0', '1000'],
    ['1001', '0'],
  ])
  await expect(page.getByTestId('replace-decline')).toHaveCount(1)
  await page.getByTestId('pledge-filter').filter({ hasText: 'Canceled or replaced' }).click()
  await expect(page).toHaveURL('/account?history=withdrawn')
  await expect(page.getByText('No canceled or replaced pledges.')).toBeVisible()
  await expect(confirmation).toHaveCount(0)
  const report = await page.request.get(`/api/v1/payments/accounting/${id}`)
  expect(await report.json()).toMatchObject({
    accounting: {
      pledgedCents: '2001',
      activity: { supporters: 1, pledges: 2, settled: 1, withdrawn: 0 },
    },
  })
})
