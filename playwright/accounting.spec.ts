import { navigateTo } from './helpers/hydration'
import { test } from './helpers/test'
import { expect } from '@playwright/test'

const api = 'http://127.0.0.1:3200/api/v1'

test('public accounts break out both beneficiaries without personal pledge data', async ({
  request,
}) => {
  const response = await request.get(`${api}/petitions/repair`)
  const { petition } = await response.json()
  const totals = await request.get(`${api}/accounting/${petition.id}`)
  expect(totals.ok()).toBe(true)
  const {
    accounting,
  }: {
    accounting: {
      currency: string
      pledgedCents: string
      charities: { charityName: string; pledgedCents: string }[]
    }
  } = await totals.json()
  expect(accounting.currency).toBe('USD')
  expect(accounting.charities).toHaveLength(2)
  const [first, second] = accounting.charities
  expect(first.charityName).toBe('Evergreen Trails')
  expect(second.charityName).toBe('Repair Together')
  expect(first).not.toHaveProperty('ownCents')
  expect(BigInt(accounting.pledgedCents)).toBe(
    BigInt(first.pledgedCents) + BigInt(second.pledgedCents),
  )
  const missing = await request.get(`${api}/accounting/missing`)
  expect(missing.status()).toBe(404)
})

test('API checks session, membership in petition and duplicates for each beneficiary', async ({
  request,
}) => {
  const { petition } = await (await request.get(`${api}/petitions/repair`)).json()
  const data = { charityId: petition.charities[0].charityId, usdCents: 101 }
  const url = `${api}/petitions/repair/pledges`
  expect((await request.post(url, { data })).status()).toBe(401)
  expect((await request.post(`${api}/preview-sessions`, { data: {} })).status()).toBe(201)
  expect((await request.post(`${api}/petitions/coast/pledges`, { data })).status()).toBe(422)
  expect((await request.post(url, { data })).status()).toBe(201)
  expect((await request.post(url, { data })).status()).toBe(422)
  const updated = await request.get(`${api}/petitions/repair`)
  expect((await updated.json()).petition.charities[0].ownCents).toBe('101')
})

test('the public ledger itemizes payments for each charity without donor identities', async ({
  page,
}) => {
  await navigateTo(page, '/accounting')
  await expect(page.getByRole('heading', { name: 'Public accounting' })).toBeVisible()
  await page.getByTestId('accounts-detail').filter({ hasText: 'Pine & Peak' }).click()
  await expect(page).toHaveURL(/\/accounting\?id=[0-9a-f-]+$/)
  const first = page.getByRole('article', { name: 'Evergreen Trails' })
  await expect(first.getByRole('term')).toHaveText([
    'Pledged',
    'Pending',
    'Declined',
    'Awaiting reconciliation',
    'Settled',
    'Fees',
    'Refunds',
    'Disputes',
    'Grants paid',
    'Remaining balance',
  ])
  await expect(
    page.getByRole('article', { name: 'Repair Together' }).getByRole('definition'),
  ).toHaveCount(10)
  await expect(page.getByTestId('all-accounts')).toHaveAttribute('href', '/accounting')
  await page.getByTestId('accounted-post').click()
  await expect(page.getByRole('heading', { name: /Pine & Peak/ })).toBeVisible()
  await page.getByTestId('post-ledger').click()
  await expect(page).toHaveURL(/\/accounting\?id=[0-9a-f-]+$/)
  await page.getByTestId('language').click()
  await expect(page.getByRole('heading', { name: 'Cuentas de la petición' })).toBeVisible()
  await expect(first.getByText('Subvenciones pagadas')).toBeVisible()
  await expect(first.getByText('Saldo restante')).toBeVisible()
})
