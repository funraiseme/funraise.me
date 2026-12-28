import { afterEach, expect, test } from 'bun:test'
import { previewPetitionId, seedPreview } from '../../../services/preview/fixtures.mts'
import { serve } from './listener.mts'

if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-')) {
  throw new Error('Petition route tests require a temporary database')
}

const prior = process.env.FUNRAISE_PREVIEW
afterEach(() => {
  if (prior === undefined) Reflect.deleteProperty(process.env, 'FUNRAISE_PREVIEW')
  else process.env.FUNRAISE_PREVIEW = prior
})

test('preview seeding is idempotent and both petition aliases resolve without changing pledges', async () => {
  process.env.FUNRAISE_PREVIEW = '1'
  await using api = await serve(true)
  await seedPreview()
  const repair = await (await api.request('/petitions/repair', 200)).json()
  expect(repair.petition.charities).toHaveLength(2)
  await seedPreview()
  expect(await (await api.request('/petitions/repair', 200)).json()).toEqual(repair)
  const coast = await (await api.request('/petitions/coast', 200)).json()
  expect(coast.petition.charities).toHaveLength(1)
})

test('public accounting exposes beneficiary totals without the viewer pledge', async () => {
  process.env.FUNRAISE_PREVIEW = '1'
  await seedPreview()
  await using api = await serve(true)
  const index = await (await api.request('/accounting', 200)).json()
  expect(index.accounting.currency).toBe('USD')
  const ledger = await (await api.request(`/accounting/${previewPetitionId('repair')}`, 200)).json()
  expect(ledger.accounting.charities).toHaveLength(2)
  for (const charity of ledger.accounting.charities) {
    expect(Object.keys(charity).toSorted()).toEqual(['charityId', 'charityName', 'pledgedCents'])
  }
  await api.request('/accounting?cursor=invalid', 422)
  await api.request('/accounting/invalid', 404)
  await api.request(`/accounting/${Bun.randomUUIDv7()}`, 404)
})

test('monthly accounting refuses invalid periods and future forecasts', async () => {
  await using api = await serve(true)
  await Promise.all(
    ['2024-13', '2024-00', '02-2024', '9999-12'].map(month =>
      api.request(`/accounting/months/${month}`, 422),
    ),
  )
  const month = new Date().toISOString().slice(0, 7)
  const result = await api.request(`/accounting/months/${month}`, 200)
  expect(await result.json()).toMatchObject({
    currency: 'USD',
    month,
    timeZone: 'UTC',
    inProgress: true,
  })
})
