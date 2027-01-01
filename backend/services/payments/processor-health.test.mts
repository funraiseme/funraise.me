import { adminOverview } from '../admin/overview.mts'
import { afterEach, expect, spyOn, test } from 'bun:test'
import { processor, type Query, type Reply } from './processor-fixture.mts'
import sql from 'sql-template-strings'
import * as database from '../../data-stores/psql/index.mts'
import { collectionFixture } from './collection-fixture.mts'
import * as gateway from './gateway.mts'
import { processorHealth, resolveProcessorIssue } from './processor-health.mts'
import { checkProcessorReport } from './processor-report.mts'

const { admin, owner } = collectionFixture()
const day = 86400000
const initial = Date.UTC(2030, 0, 1)
const grace = 15 * 60000
afterEach(async () => {
  await database.write(sql`/* clearRecoveryCases */
    WITH cleared AS (DELETE FROM processor_discrepancies WHERE event_reference LIKE 'adjustment:outage-%')
    DELETE FROM processor_report_checkpoints WHERE provider='braintree_sandbox'
  `)
})
async function recoverDays(days: number): Promise<void> {
  await checkProcessorReport()
  if (days > 1) await recoverDays(days - 1)
}
test('interrupted 801-credit scan survives a month offline, deduplicates replay and preserves closed investigations', async () => {
  const mock = processor()
  using provider = spyOn(gateway, 'paymentProvider').mockReturnValue('braintree_sandbox')
  using sandbox = spyOn(gateway, 'sandbox').mockReturnValue(mock)
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using now = spyOn(Date, 'now').mockReturnValue(initial + day + grace)
  const ids = Array.from({ length: 801 }, (_, n) => `outage-${n}`)
  let interrupted = true
  using transport = spyOn(Object.getPrototypeOf(mock.http), 'post').mockImplementation(
    (path: string, input: Query, reply: Reply) => {
      if (path.endsWith('/advanced_search_ids')) {
        const rows = input.search.settledAt.min.getTime() === initial ? ids : []
        queueMicrotask(() => reply(null, { searchResults: { ids: [...rows], pageSize: 50 } }))
        return
      }
      if (interrupted && input.search.ids?.includes('outage-550')) {
        queueMicrotask(() => reply(new Error('Interrupted')))
        return
      }
      const transaction = input.search.ids?.map(id => ({
        id,
        type: 'credit',
        refundedTransactionId: 'outage-sale',
        amount: '1.00',
        currencyIsoCode: 'USD',
        status: 'settled',
      }))
      queueMicrotask(() => reply(null, { creditCardTransactions: { transaction } }))
    },
  )
  await checkProcessorReport()
  expect(Date.parse((await processorHealth()).nextStartAt ?? '')).toBe(initial)
  expect(log).toHaveBeenCalledWith('Processor report unavailable')
  const partial = await processorHealth()
  expect(partial.items).toHaveLength(30)
  expect(partial.nextCursor).toBeTruthy()
  expect((await processorHealth(partial.nextCursor ?? undefined)).items[0].id).not.toBe(
    partial.items[29].id,
  )
  interrupted = false
  now.mockReturnValue(initial + 31 * day + grace)
  await checkProcessorReport()
  expect(await processorHealth()).toMatchObject({
    backlogMinutes: 29 * 1440,
    lastAttemptComplete: true,
  })
  expect(log).toHaveBeenCalledWith('Processor report discrepancy')
  const { rows } = await database.write<{ count: number }>(sql`/* countOutageCases */
    SELECT COUNT(*)::int AS count FROM processor_discrepancies WHERE event_reference LIKE 'adjustment:outage-%'
  `)
  expect(rows[0].count).toBe(801)
  const dashboard = await adminOverview()
  expect(dashboard.counts.discrepancies).toBe(101)
  expect(dashboard.processor.backlogMinutes).toBe(29 * 1440)
  expect(JSON.stringify(dashboard)).not.toContain('adjustment:outage-')
  const id = partial.items[0].id
  expect(await resolveProcessorIssue(owner, id, 'unauthorized')).toBe(false)
  expect(await resolveProcessorIssue(admin, id, '  ')).toBe(false)
  const decisions = await Promise.all([
    resolveProcessorIssue(admin, id, 'verified'),
    resolveProcessorIssue(admin, id, 'verified'),
  ])
  expect(decisions.filter(Boolean)).toHaveLength(1)
  expect((await processorHealth(undefined, true)).items).toContainEqual(
    expect.objectContaining({ id, note: 'verified' }),
  )
  const events = await database.write(sql`/* outageAudit */
    SELECT id FROM admin_decision_events WHERE decision='resolve_processor_issue' AND record_key=${id} AND operator_key=${admin}
  `)
  expect(events.rowCount).toBe(1)
  await recoverDays(29)
  expect(Date.parse((await processorHealth()).nextStartAt ?? '')).toBe(initial + 31 * day)
  expect(transport).toHaveBeenCalled()
  expect(provider).toHaveBeenCalled()
  expect(sandbox).toHaveBeenCalled()
})
