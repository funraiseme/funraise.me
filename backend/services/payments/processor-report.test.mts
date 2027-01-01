import { afterEach, expect, spyOn, test } from 'bun:test'
import { processor, type Query, type Reply } from './processor-fixture.mts'
import sql from 'sql-template-strings'
import * as database from '../../data-stores/psql/index.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import * as gateway from './gateway.mts'
import { processorHealth, resolveProcessorIssue } from './processor-health.mts'
import { checkProcessorReport } from './processor-report.mts'

const { admin, owner, charity, petition, dispatch, findCharge } = collectionFixture()
async function seedCredits() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 2000)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  const id = await findCharge()
  const entries = await database.write(sql`/* seedReportCredits */
    WITH method AS (
      UPDATE payment_methods SET provider='braintree_sandbox' WHERE owner_user_id=${owner} AND card_id=${card}
    )
    INSERT INTO payment_entries (charge_id,kind,usd_minor_units,event_reference)
    SELECT ${id},'refund',1,'adjustment:refund-'||n FROM generate_series(1,1000) n
  `)
  expect(entries.rowCount).toBe(1000)
  return id
}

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
  const original = (await processorHealth()).items.find(
    row => row.reference === `settlement:${sale.id}`,
  )
  if (!original) throw new Error('Missing sale discrepancy')
  expect(original.expectedCents).toBe('2001')
  expect(await resolveProcessorIssue(admin, original.id, 'Statement reviewed')).toBe(true)
  await checkProcessorReport()
  const reopened = (await processorHealth()).items.filter(
    row => row.reference === original.reference,
  )
  expect(reopened).toHaveLength(1)
  expect(reopened[0].id).not.toBe(original.id)
  expect(reopened[0].note).toBeNull()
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

afterEach(async () => {
  await database.write(sql`/* resetProcessorCoverage */
    WITH cleared AS (DELETE FROM processor_discrepancies WHERE event_reference LIKE 'settlement:preview-%')
    DELETE FROM processor_report_checkpoints WHERE provider='braintree_sandbox'
  `)
})

async function nextStart() {
  const { rows } = await database.write<{ next_start_at: Date }>(sql`/* readTestProcessorCoverage */
    SELECT next_start_at FROM processor_report_checkpoints WHERE provider='braintree_sandbox'
  `)
  return rows[0]?.next_start_at.getTime()
}

const day = 86_400_000
const initial = Date.UTC(2030, 0, 1)
const grace = 15 * 60_000
const emptyReport = { searchResults: { ids: [], pageSize: 50 } }

test('downtime preserves the first unseen settlement minute while the rolling search continues', async () => {
  const mock = processor()
  using provider = spyOn(gateway, 'paymentProvider').mockReturnValue('braintree_sandbox')
  using sandbox = spyOn(gateway, 'sandbox').mockReturnValue(mock)
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using now = spyOn(Date, 'now').mockReturnValue(initial + day + grace)
  const windows: number[][] = []
  let failedStart: number | undefined = initial
  using transport = spyOn(Object.getPrototypeOf(mock.http), 'post').mockImplementation(
    (_path: string, input: Query, reply: Reply) => {
      const { min, max } = input.search.settledAt
      windows.push([min.getTime(), max.getTime() + 60000])
      queueMicrotask(() => {
        if (min.getTime() === failedStart) reply(new Error('Offline'))
        else reply(null, emptyReport)
      })
    },
  )
  await checkProcessorReport()
  expect(await nextStart()).toBe(initial)
  expect(windows.splice(0)).toEqual([[initial, initial + day]])
  const end = initial + 3.5 * day
  now.mockReturnValue(end + grace)
  await checkProcessorReport()
  expect(await nextStart()).toBe(initial)
  expect(await processorHealth()).toMatchObject({
    lastCheckedAt: null,
    lastAttemptComplete: false,
    backlogMinutes: 3600,
  })
  const recent = [end - day, end]
  expect(windows.splice(0)).toEqual([recent, [initial, initial + day]])
  failedStart = undefined
  await checkProcessorReport()
  expect(await nextStart()).toBe(initial + day)
  expect(windows.splice(0)).toEqual([recent, [initial, initial + day]])
  failedStart = end - day
  await checkProcessorReport()
  expect(await nextStart()).toBe(initial + 2 * day)
  expect(windows.splice(0)).toEqual([recent, [initial + day, initial + 2 * day]])
  // The last historical interval succeeds while the rolling report still fails.
  await checkProcessorReport()
  expect(await nextStart()).toBe(end - day)
  expect(windows.splice(0)).toEqual([recent, [initial + 2 * day, end - day]])
  // Next tick, recover the fifteen minutes that just aged out before advancing.
  now.mockReturnValue(end + 2 * grace)
  failedStart = undefined
  await checkProcessorReport()
  expect(await nextStart()).toBe(end + grace)
  const following = [end - day + grace, end + grace]
  expect(windows.splice(0)).toEqual([following, [end - day, end - day + grace]])
  failedStart = following[0]
  await checkProcessorReport()
  expect(await nextStart()).toBe(end + grace)
  expect(await processorHealth()).toMatchObject({
    lastCheckedAt: new Date(end + 2 * grace).toISOString(),
    lastAttemptComplete: false,
    backlogMinutes: 0,
  })
  expect(windows).toEqual([following])
  expect(log.mock.calls).toEqual(Array.from({ length: 5 }, () => ['Processor report unavailable']))
  expect(transport).toHaveBeenCalledTimes(12)
  expect(provider).toHaveBeenCalled()
  expect(sandbox).toHaveBeenCalled()
})

test('a delayed processor check cannot rewind a newer completed window', async () => {
  const mock = processor()
  using provider = spyOn(gateway, 'paymentProvider').mockReturnValue('braintree_sandbox')
  using sandbox = spyOn(gateway, 'sandbox').mockReturnValue(mock)
  using now = spyOn(Date, 'now').mockReturnValue(initial + day + grace)
  const held = Promise.withResolvers<Reply>()
  using transport = spyOn(Object.getPrototypeOf(mock.http), 'post')
    .mockImplementationOnce((_path: string, _input: Query, reply: Reply) => held.resolve(reply))
    .mockImplementation((_path: string, _input: Query, reply: Reply) =>
      queueMicrotask(() => reply(null, emptyReport)),
    )
  const delayed = checkProcessorReport()
  const release = await held.promise
  try {
    expect(await nextStart()).toBe(initial)
    now.mockReturnValue(initial + 2 * day + grace)
    await checkProcessorReport()
    expect(await nextStart()).toBe(initial + 2 * day)
  } finally {
    release(null, emptyReport)
    await delayed
  }
  expect(await nextStart()).toBe(initial + 2 * day)
  expect(transport).toHaveBeenCalledTimes(3)
  expect(provider).toHaveBeenCalled()
  expect(sandbox).toHaveBeenCalled()
})

test('a checkpoint outage reports unavailability before starting a search', async () => {
  using provider = spyOn(gateway, 'paymentProvider').mockReturnValue('braintree_sandbox')
  using sandbox = spyOn(gateway, 'sandbox').mockImplementation(() => {
    throw new Error('Unexpected gateway call')
  })
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using unavailable = spyOn(database, 'write').mockRejectedValueOnce(new Error('Database offline'))
  await checkProcessorReport()
  expect(log.mock.calls).toEqual([['Processor report unavailable']])
  expect(provider).toHaveBeenCalled()
  expect(unavailable).toHaveBeenCalledTimes(1)
  expect(sandbox).not.toHaveBeenCalled()
})
