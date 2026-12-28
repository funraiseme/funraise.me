import { expect, test } from '@playwright/test'

test('compiled API publishes an empty balance and distinguishes unknown petitions', async ({ request }) => {
  const totals = await request.get('http://127.0.0.1:3200/accounting')
  expect(totals.ok()).toBe(true)
  expect(await totals.json()).toEqual({
    currency: 'USD', creditedCents: '0', reservedCents: '0', availableCents: '0',
  })
  const missing = await request.get('http://127.0.0.1:3200/accounting/missing')
  expect(missing.status()).toBe(404)
})
