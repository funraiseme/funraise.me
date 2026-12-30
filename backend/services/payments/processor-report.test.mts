import { expect, spyOn, test } from 'bun:test'
import braintree from 'braintree'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import * as gateway from './gateway.mts'
import { checkProcessorReport } from './processor-report.mts'

const { admin, owner, charity, petition, dispatch, findCharge } = collectionFixture()
function processor() {
  const mock = new braintree.BraintreeGateway({
    environment: braintree.Environment.Sandbox,
    merchantId: 'example',
    publicKey: 'example',
    privateKey: 'example',
  })
  if (!('http' in mock)) throw new Error('Expected SDK transport')
  return mock
}

async function seedCredits() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 2000)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  const id = await findCharge()
  const entries = await write(sql`/* seedReportCredits */
    WITH method AS (
      UPDATE payment_methods SET provider='braintree_sandbox' WHERE owner_user_id=${owner} AND card_id=${card}
    )
    INSERT INTO payment_entries (charge_id,kind,usd_minor_units,event_reference)
    SELECT ${id},'refund',1,'adjustment:refund-'||n FROM generate_series(1,1000) n
  `)
  expect(entries.rowCount).toBe(1000)
  return id
}

type Query = { search: { settledAt: { min: Date; max: Date }; ids?: string[] } }
type Reply = (error: Error | null, data?: unknown) => void

test('the processor checks every SQL page and detects discrepancies and duplicate references across pages', async () => {
  const charge = await seedCredits()
  const sale = {
    id: `preview-${charge}`,
    orderId: charge,
    type: 'sale',
    currencyIsoCode: 'USD',
    status: 'settled',
    amount: '20.00',
  }
  const ids = Array.from({ length: 1000 }, (_, index) => `refund-${index + 1}`)
  const mock = processor()
  using provider = spyOn(gateway, 'paymentProvider').mockReturnValue('braintree_sandbox')
  using sandbox = spyOn(gateway, 'sandbox').mockReturnValue(mock)
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using submit = spyOn(mock.transaction, 'sale').mockRejectedValue(new Error('No sales allowed'))
  using transport = spyOn(Object.getPrototypeOf(mock.http), 'post').mockImplementation(
    (path: string, input: Query, reply: Reply) => {
      if (path.endsWith('/advanced_search_ids')) {
        queueMicrotask(() =>
          reply(null, { searchResults: { ids: [...ids, sale.id], pageSize: 50 } }),
        )
        return
      }
      const rows = input.search.ids?.map(id =>
        id === sale.id
          ? sale
          : {
              ...sale,
              type: 'credit',
              amount: '0.01',
              id,
              refundedTransactionId: `preview-${charge}`,
            },
      )
      queueMicrotask(() => reply(null, { creditCardTransactions: { transaction: rows } }))
    },
  )
  await checkProcessorReport()
  expect(log).not.toHaveBeenCalled()
  expect(transport).toHaveBeenCalledTimes(22)
  sale.amount = '20.01'
  await checkProcessorReport()
  expect(log.mock.calls).toEqual([['Processor report discrepancy']])
  sale.amount = '20.00'
  ids[999] = ids[0]
  await checkProcessorReport()
  expect(log.mock.calls.at(-1)).toEqual(['Processor report unavailable'])
  expect(submit).not.toHaveBeenCalled()
  expect(provider).toHaveBeenCalled()
  expect(sandbox).toHaveBeenCalled()
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('1000')
})

test('a saturated search splits at minute boundaries before fetching any transaction detail', async () => {
  const mock = processor()
  using provider = spyOn(gateway, 'paymentProvider').mockReturnValue('braintree_sandbox')
  using sandbox = spyOn(gateway, 'sandbox').mockReturnValue(mock)
  using log = spyOn(console, 'error').mockImplementation(() => {})
  const windows: { min: number; max: number }[] = []
  let saturated = false
  using transport = spyOn(Object.getPrototypeOf(mock.http), 'post').mockImplementation(
    (_path: string, input: Query, reply: Reply) => {
      const { min, max } = input.search.settledAt
      windows.push({ min: min.getTime(), max: max.getTime() + 60000 })
      const ids = saturated || windows.length === 1 ? { length: 50000 } : []
      queueMicrotask(() => reply(null, { searchResults: { ids, pageSize: 50 } }))
    },
  )
  await checkProcessorReport()
  expect(log).not.toHaveBeenCalled()
  expect(transport).toHaveBeenCalledTimes(3)
  const [all, early, late] = windows
  expect(all.max - all.min).toBe(86400000)
  expect(early.min).toBe(all.min)
  expect(early.max).toBe(late.min)
  expect(late.max).toBe(all.max)
  saturated = true
  await checkProcessorReport()
  expect(log.mock.calls).toEqual([['Processor report unavailable']])
  const last = windows.at(-1)
  expect(last && last.max - last.min).toBe(60000)
  expect(windows.length).toBeLessThan(16)
  expect(provider).toHaveBeenCalled()
  expect(sandbox).toHaveBeenCalled()
})
