import { expect, test } from '@playwright/test'

const api = 'http://127.0.0.1:3200/api/v1'

test('public accounts break out both beneficiaries without personal pledge data', async ({ request }) => {
  const response = await request.get(`${api}/petitions/repair`)
  const { petition } = await response.json()
  const totals = await request.get(`${api}/accounting/${petition.id}`)
  expect(totals.ok()).toBe(true)
  const { accounting } = await totals.json()
  expect(accounting.currency).toBe('USD')
  expect(accounting.charities).toHaveLength(2)
  const [first, second] = accounting.charities
  expect(first.charityName).toBe('Evergreen Trails')
  expect(second.charityName).toBe('Repair Together')
  expect(first).not.toHaveProperty('ownCents')
  expect(BigInt(accounting.pledgedCents)).toBe(BigInt(first.pledgedCents) + BigInt(second.pledgedCents))
  const missing = await request.get(`${api}/accounting/missing`)
  expect(missing.status()).toBe(404)
})

test('API checks session, membership in petition and duplicates for each beneficiary', async ({ request }) => {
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
