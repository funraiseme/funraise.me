import { searchResults, reportResults } from './processor-fixture.mts'
import { adminOverview } from '../admin/overview.mts'
import { pledgeUpdates } from '../notifications/pledge-updates.mts'
import { closeAccount } from '../accounts/closure.mts'
import { processVaultRemovals } from './vault-removal.mts'
import { checkProcessorReport } from './processor-report.mts'
import { Readable } from 'node:stream'
import { afterEach, expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { paymentOperations } from '../admin/payments.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectPledge, recordSettlement } from './charges.mts'
import { collectionFixture } from './collection-fixture.mts'
import { sandbox } from './gateway.mts'
import { reconcileSubmitted } from './reconcile.mts'
import { recoverPayments } from './recovery.mts'

const { admin, owner, charity, petition, dispatch, findCharge } = collectionFixture()
const keys = ['BRAINTREE_MERCHANT_ID', 'BRAINTREE_PUBLIC_KEY', 'BRAINTREE_PRIVATE_KEY']
const saved = keys.map(key => ({ key, value: process.env[key] }))
afterEach(async () => {
  for (const { key, value } of saved) {
    if (value === undefined) Reflect.deleteProperty(process.env, key)
    else process.env[key] = value
  }
  // Sandbox coverage persists independently of the donor and its charges.
  // Leave the next suite free to start its own settlement timeline.
  await write(sql`/* resetRecoveryReport */
    WITH cleared AS (
      DELETE FROM processor_discrepancies WHERE event_reference IN ('settlement:found-1','adjustment:credit')
    )
    DELETE FROM processor_report_checkpoints WHERE provider='braintree_sandbox'
  `)
})

async function uncertain() {
  expect(await recoverPayments(null)).toBeNull()
  const card = await attachCard(owner, 'fake-uncertain-nonce')
  await pledgeCard(owner, card, petition, charity, 107)
  await approveCompletion(admin, petition, 'Confirmed')
  await dispatch(1)
  const id = await findCharge()
  const changed = await write(sql`/* recoverSandboxFixture */
    UPDATE payment_methods SET provider='braintree_sandbox' WHERE owner_user_id=${owner} AND card_id=${card}
  `)
  expect(changed.rowCount).toBe(1)
  process.env.FUNRAISE_PREVIEW = '0'
  for (const key of keys) process.env[key] = 'example'
  return {
    id: 'found-1',
    orderId: id,
    type: 'sale',
    currencyIsoCode: 'USD',
    amount: '1.07',
    status: 'settled',
  }
}

async function age(id: string, reference: string | null = null) {
  const result = await write(sql`/* agePaymentForReview */
    UPDATE payment_charges SET claimed_at=now()-interval '20 minutes', provider_reference=${reference}
    WHERE id=${id} AND state='uncertain'
  `)
  expect(result.rowCount).toBe(1)
}

test('concurrent recovery looks up the original order, never charges it, and credits once after independent lookup', async () => {
  const sale = await uncertain()
  const api = Object.getPrototypeOf(sandbox().transaction)
  using submit = spyOn(api, 'sale').mockRejectedValue(new Error('Unexpected sale'))
  using find = spyOn(api, 'find').mockResolvedValue(sale)
  const orders: string[] = []
  using search = spyOn(api, 'search').mockImplementation(
    (query: (builder: { orderId: () => { is: (id: string) => void } }) => void) => {
      query({
        orderId: () => ({
          is: id => {
            orders.push(id)
          },
        }),
      })
      return searchResults([sale])
    },
  )
  using log = spyOn(console, 'info').mockImplementation(() => {})
  await recoverPayments(null)
  expect(search).not.toHaveBeenCalled()
  await age(sale.orderId)
  await recoverPayments(sale.orderId)
  expect(search).not.toHaveBeenCalled()
  await Promise.all([recoverPayments(null), recoverPayments(null), collectPledge(sale.orderId)])
  expect(orders.length).toBeGreaterThan(0)
  expect(new Set(orders)).toEqual(new Set([sale.orderId]))
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    pendingCents: '107',
    settledCents: '0',
  })
  expect((await pledgeUpdates(owner)).updates.map(item => item.kind)).toContain('submitted')
  await Promise.all([reconcileSubmitted(null), reconcileSubmitted(null)])
  expect(find).toHaveBeenCalledWith(sale.id)
  expect((await paymentAccounting(petition))?.charities[0].settledCents).toBe('107')
  const notices = await write(
    sql`/* countRecoveredNotices */ SELECT charge_id FROM payment_notification_deliveries WHERE charge_id=${sale.orderId}`,
  )
  expect(notices.rowCount).toBe(1)
  expect(submit).not.toHaveBeenCalled()
  expect(log).toHaveBeenCalledWith('Payment recovery sweep complete')
})

test('incomplete or ambiguous search results stay frozen and generate sanitized review signals', async () => {
  const sale = await uncertain()
  await age(sale.orderId, sale.id)
  const api = Object.getPrototypeOf(sandbox().transaction)
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using search = spyOn(api, 'search')
  const cases = [
    Readable.from([sale]),
    searchResults([]),
    searchResults([sale, sale]),
    searchResults([sale], [sale.id, 'missing']),
    searchResults([sale], ['unexpected']),
    searchResults([{ ...sale, id: 'different' }]),
    searchResults([{ ...sale, amount: '2.00' }]),
    searchResults([{ ...sale, orderId: petition }]),
    searchResults([{ ...sale, status: 'gateway_rejected', gatewayRejectionReason: 'duplicate' }]),
  ]
  for (const stream of cases) search.mockReturnValueOnce(stream)
  await Promise.all(cases.map(() => recoverPayments(null)))
  expect(search).toHaveBeenCalledTimes(cases.length)
  expect((await paymentAccounting(petition))?.charities[0].uncertainCents).toBe('107')
  async function* interrupted() {
    yield sale
    throw new Error('private provider detail')
  }
  search.mockReturnValueOnce(Readable.from(interrupted()))
  await recoverPayments(null)
  expect(log).toHaveBeenCalledWith('Payment review backlog')
  expect(log).toHaveBeenCalledWith('Payment recovery sweep failed')
  expect(JSON.stringify(log.mock.calls)).not.toContain('private provider detail')
  expect((await paymentOperations('review')).items).toMatchObject([
    { id: sale.orderId, reference: sale.id, state: 'uncertain' },
  ])
  expect((await pledgeUpdates(owner)).updates.map(row => row.kind).toSorted()).toEqual([
    'approved',
    'uncertain',
  ])
  const declined = { ...sale, status: 'processor_declined' }
  search.mockReturnValueOnce(searchResults([declined]))
  using find = spyOn(api, 'find').mockResolvedValue(declined)
  await recoverPayments(null)
  await reconcileSubmitted(null)
  expect(find).toHaveBeenCalledWith(sale.id)
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    declinedCents: '107',
    settledCents: '0',
  })
  expect((await pledgeUpdates(owner)).updates.map(row => row.kind).toSorted()).toEqual([
    'approved',
    'declined',
  ])
  expect((await paymentOperations('review')).items).toHaveLength(0)
})

test('a Braintree page error cannot complete a partial order lookup or emit a healthy heartbeat', async () => {
  const sale = await uncertain()
  await age(sale.orderId)
  const gateway = sandbox()
  if (!('http' in gateway)) throw new Error('Missing SDK transport')
  using info = spyOn(console, 'info').mockImplementation(() => {})
  using errors = spyOn(console, 'error').mockImplementation(() => {})
  using post = spyOn(Object.getPrototypeOf(gateway.http), 'post').mockImplementation(
    (path: string, input: unknown, reply: (error: Error | null, data?: unknown) => void) => {
      if (path.endsWith('/advanced_search_ids')) {
        expect(input).toEqual({ search: { orderId: { is: sale.orderId } } })
        queueMicrotask(() => reply(null, { searchResults: { ids: [sale.id], pageSize: 1 } }))
      } else {
        queueMicrotask(() => reply(new Error('private page error')))
      }
    },
  )
  await recoverPayments(null)
  expect(post).toHaveBeenCalledTimes(2)
  expect(info).not.toHaveBeenCalledWith('Payment recovery sweep complete')
  expect(errors).toHaveBeenCalledWith('Payment recovery sweep failed')
  expect(JSON.stringify(errors.mock.calls)).not.toContain('private page error')
  expect((await paymentAccounting(petition))?.charities[0].uncertainCents).toBe('107')
})

test('scheduled processor checks flag unposted sales, refunds, mismatched amounts and incomplete reports without changing balances', async () => {
  expect(await checkProcessorReport()).toBeNull()
  const sale = await uncertain()
  const api = Object.getPrototypeOf(sandbox().transaction)
  const windows: number[] = []
  const between = (start: Date, end: Date) => {
    windows.push(end.getTime() + 60_000 - start.getTime())
  }
  let entries: (typeof sale & { refundedTransactionId?: string })[] = [sale]
  let advertisedCount: number | undefined
  using search = spyOn(api, 'search').mockImplementation(
    (query: (builder: { settledAt: () => { between: typeof between } }) => void) => {
      query({ settledAt: () => ({ between }) })
      return reportResults(entries, undefined, advertisedCount)
    },
  )
  using log = spyOn(console, 'error').mockImplementation(() => {})
  await checkProcessorReport()
  expect(log).toHaveBeenCalledWith('Processor report discrepancy')
  await recordSettlement(sale.orderId, sale.id, '107')
  log.mockClear()
  await checkProcessorReport()
  expect(log).not.toHaveBeenCalled()
  entries = [{ ...sale, amount: '1.08' }]
  await checkProcessorReport()
  expect(log).toHaveBeenCalledTimes(1)
  entries = [{ ...sale, id: 'credit', type: 'credit', refundedTransactionId: sale.id }]
  await checkProcessorReport()
  expect(log).toHaveBeenCalledTimes(2)
  entries = [sale, sale]
  await checkProcessorReport()
  expect(log).toHaveBeenCalledWith('Processor report unavailable')
  entries = []
  await checkProcessorReport()
  expect(search).toHaveBeenCalledTimes(6)
  expect(windows).toEqual(Array.from({ length: 6 }, () => 86_400_000))
  log.mockClear()
  search.mockImplementationOnce(() => reportResults([sale], ['unexpected']))
  await checkProcessorReport()
  expect(log).toHaveBeenCalledWith('Processor report unavailable')
  log.mockClear()
  advertisedCount = 1
  await checkProcessorReport()
  advertisedCount = -1
  await checkProcessorReport()
  advertisedCount = undefined
  entries = [{ ...sale, type: 'credit' }]
  await checkProcessorReport()
  entries = [{ ...sale, currencyIsoCode: 'EUR' }]
  await checkProcessorReport()
  expect(log.mock.calls).toEqual(Array.from({ length: 4 }, () => ['Processor report unavailable']))
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('107')
})

test('closure removes vaulted methods after commit, with retries for uncertain deletes', async () => {
  for (const key of keys) process.env[key] = 'example'
  const gateway = sandbox()
  using create = spyOn(Object.getPrototypeOf(gateway.customer), 'create').mockImplementation(() =>
    Promise.resolve({ success: true, customer: { creditCards: [{ token: crypto.randomUUID() }] } }),
  )
  using remove = spyOn(Object.getPrototypeOf(gateway.paymentMethod), 'delete')
    .mockRejectedValueOnce(new Error('timeout'))
    .mockRejectedValueOnce(Object.assign(new Error('absent'), { type: 'notFoundError' }))
    .mockResolvedValue(undefined)
  using signal = spyOn(console, 'error').mockImplementation(() => {})
  await attachCard(owner, 'fake-expiring-nonce')
  process.env.FUNRAISE_PREVIEW = '0'
  await attachCard(owner, 'synthetic')
  await attachCard(owner, 'synthetic')
  await processVaultRemovals()
  expect(remove).not.toHaveBeenCalled()
  expect(await closeAccount(owner)).toBe(true)
  const reminders = await write(sql`/* remainingCardReminders */
    SELECT card_id FROM card_reminders WHERE owner_user_id=${owner} LIMIT 1
  `)
  expect(reminders.rows).toEqual([])
  await expect(attachCard(owner, 'synthetic')).rejects.toThrow('Account unavailable')
  expect(create).toHaveBeenCalledTimes(3)
  expect((await adminOverview()).counts).toMatchObject({
    removals: 3,
    removalsDue: 3,
    removalsWaiting: 0,
  })
  process.env.FUNRAISE_PREVIEW = '1'
  await processVaultRemovals()
  expect(remove).not.toHaveBeenCalled()
  process.env.FUNRAISE_PREVIEW = '0'
  await Promise.all([processVaultRemovals(), processVaultRemovals()])
  expect(signal.mock.calls).toEqual([['Vault removal pending']])
  expect(remove).toHaveBeenCalledTimes(3)
  await processVaultRemovals()
  expect(remove).toHaveBeenCalledTimes(3)
  expect((await adminOverview()).counts).toMatchObject({
    removals: 1,
    removalsDue: 0,
    removalsWaiting: 1,
  })
  const retry = await write(sql`/* retryAmbiguousRemoval */
    UPDATE vault_removals SET available_at = now() WHERE available_at > now()
  `)
  expect(retry.rowCount).toBe(1)
  await processVaultRemovals()
  expect(remove).toHaveBeenCalledTimes(4)
  const remaining = await write(
    sql`/* countRemainingMethods */ SELECT count(*) AS pending FROM vault_removals`,
  )
  expect(remaining.rows).toEqual([{ pending: '0' }])
})
