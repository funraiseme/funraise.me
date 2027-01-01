import { withLoadDonors } from './load-donors.mts'
import { openPaymentDispatcher } from '../backend/queues/payments/enqueues.mts'
import { expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../backend/data-stores/psql/index.mts'
import { pledgeHistory } from '../backend/services/accounts/pledges.mts'
import { paymentAccounting } from '../backend/services/payments/accounting.mts'
import { attachCard } from '../backend/services/payments/cards.mts'
import { collectionFixture } from '../backend/services/payments/collection-fixture.mts'
import { recordDeduction } from '../backend/services/payments/import.mts'
import { approveCompletion, requestCollection } from '../backend/services/petitions/completion.mts'
import { pledgeCard, PledgeUnavailableError } from '../backend/services/petitions/pledge.mts'

const { admin, owner, petition, charity, other, dispatch, cleanPetition, file } =
  collectionFixture()

test('duplicate submissions and reversed refund batches preserve one receipt per beneficiary', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  const attempts = Array.from({ length: 24 }, (_, i) =>
    pledgeCard(owner, card, petition, i % 2 ? charity : other, i % 2 ? 800 : 500),
  )
  const results = await Promise.allSettled(attempts)
  expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(2)
  for (const row of results) {
    if (row.status === 'rejected') expect(row.reason).toBeInstanceOf(PledgeUnavailableError)
  }
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(2)
  const { pledges } = await pledgeHistory(owner, undefined, 'receipts')
  expect(pledges).toHaveLength(2)
  const refunds = pledges.map(row => ({
    chargeId: row.receiptReference,
    kind: 'refund',
    usdCents: row.charityId === charity ? 70 : 25,
    eventReference: `refund-${row.charityId}`,
  }))
  const batches = [file(...refunds), file(...refunds.toReversed())]
  const imports = await Promise.all(
    Array.from({ length: 12 }, (_, i) => recordDeduction(admin, batches[i % 2])),
  )
  expect(imports.filter(batch => batch.inserted === 2)).toHaveLength(1)
  expect(imports.filter(batch => batch.duplicates === 2)).toHaveLength(11)
  const totals = await paymentAccounting(petition)
  expect(totals?.charities).toMatchObject([
    { charityId: charity, settledCents: '800', refundsCents: '70', balanceCents: '730' },
    { charityId: other, settledCents: '500', refundsCents: '25', balanceCents: '475' },
  ])
  const history = await pledgeHistory(owner)
  expect(history.pledges).toHaveLength(2)
  expect(history.pledges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ charityId: charity, pledgedCents: '800', refundedCents: '70' }),
      expect.objectContaining({ charityId: other, pledgedCents: '500', refundedCents: '25' }),
    ]),
  )
})

async function writeWave(donors: string[]) {
  const cards = await Promise.all(
    donors.map(async donor => ({ donor, card: await attachCard(donor, 'fake-valid-nonce') })),
  )
  const results = await Promise.allSettled(
    cards.flatMap(({ donor, card }) =>
      [charity, other].map(beneficiary =>
        pledgeCard(donor, card, petition, beneficiary, beneficiary === charity ? 100 : 200),
      ),
    ),
  )
  expect(results.filter(row => row.status === 'rejected')).toHaveLength(0)
  return results.length
}

async function writeWaves(donors: string[], width: number, offset: number): Promise<number> {
  if (offset >= donors.length) return 0
  const [accepted, snapshot] = await Promise.all([
    writeWave(donors.slice(offset, offset + width)),
    paymentAccounting(petition),
  ])
  expect(snapshot?.charities.map(item => item.settledCents)).toEqual(['0', '0'])
  return accepted + (await writeWaves(donors, width, offset + width))
}

async function burst(size: number, verify: (count: number) => Promise<void>, waves = 1) {
  await withLoadDonors(size, async donors => {
    try {
      const width = size / waves
      await verify(await writeWaves(donors, width, 0))
    } finally {
      await cleanPetition(petition)
    }
  })
}

test('concurrent pledges and parallel collection preserve both beneficiary totals', async () => {
  await burst(16, async count => {
    await approveCompletion(admin, petition, 'Verified')
    await dispatch(count)
    const totals = await paymentAccounting(petition)
    expect(totals?.charities.map(row => row.settledCents)).toEqual(['1600', '3200'])
    const ledger = await write(sql`/* verifyConcurrentCharges */
      SELECT c.id FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
      WHERE c.petition_id=${petition} AND e.kind='settlement' LIMIT 33
    `)
    expect(ledger.rowCount).toBe(count)
  })
})

test('512 concurrent pledge writes yield exact totals with a measured beneficiary aggregation', async () => {
  await burst(256, async count => {
    expect(count).toBe(512)
    const totals = await write<{ amount: string }>(sql`/* burstTotals */
    SELECT SUM(usd_minor_units)::text AS amount FROM card_pledges
    WHERE petition_id=${petition} GROUP BY charity_id ORDER BY charity_id LIMIT 3
  `)
    expect(totals.rows.map(row => row.amount)).toEqual(['25600', '51200'])
    const profile = await write<{
      'QUERY PLAN': Array<{
        Plan: { 'Actual Rows': number; 'Shared Hit Blocks': number }
        'Execution Time': number
      }>
    }>(sql`/* profileBurst */
    EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON)
    SELECT SUM(usd_minor_units)::text AS amount FROM card_pledges
    WHERE petition_id=${petition} GROUP BY charity_id ORDER BY charity_id LIMIT 3
  `)
    const plan = profile.rows[0]['QUERY PLAN'][0]
    expect(plan.Plan['Actual Rows']).toBe(2)
    console.info(
      JSON.stringify({
        pledges: count,
        aggregateMs: plan['Execution Time'],
        sharedHits: plan.Plan['Shared Hit Blocks'],
      }),
    )
  })
})

test('32 waves of overlapping writes and public reads keep 4,096 pledges distinct', async () => {
  await burst(
    2048,
    async count => {
      expect(count).toBe(4096)
      const result = await write<{ donors: string; total: string }>(sql`/* sustainedTotals */
      SELECT count(DISTINCT owner_user_id)::text AS donors, sum(usd_minor_units)::text AS total
      FROM card_pledges WHERE petition_id=${petition}
      GROUP BY charity_id ORDER BY charity_id LIMIT 3
    `)
      expect(result.rows).toEqual([
        { donors: '2048', total: '204800' },
        { donors: '2048', total: '409600' },
      ])
    },
    32,
  )
})

test('overdue deliveries and new charges both make progress with two full batches waiting', async () => {
  await burst(100, async count => {
    await approveCompletion(admin, petition, 'Verified')
    await requestCollection(admin, petition)
    const { queue, dispatchCollections } = openPaymentDispatcher()
    try {
      // The queue accepted but lost the entire first batch before any claim.
      using accepted = spyOn(queue, 'addBulk').mockResolvedValue([])
      expect(await dispatchCollections()).toBe(100)
      const overdue = new Set(accepted.mock.calls[0][0].map(job => job.data.chargeId))
      await write(sql`/* ageLostBatch */
        UPDATE payment_charges SET enqueued_at=now()-interval '6 minutes'
        WHERE petition_id=${petition} AND enqueued_at IS NOT NULL
      `)
      expect(await dispatchCollections()).toBe(100)
      const mixed = accepted.mock.calls[1][0].map(job => job.data.chargeId)
      expect(mixed.some(id => overdue.has(id))).toBe(true)
      expect(mixed.some(id => !overdue.has(id))).toBe(true)
      expect(await dispatchCollections()).toBe(100)
      const rest = accepted.mock.calls[2][0].map(job => job.data.chargeId)
      expect(new Set([...mixed, ...rest]).size).toBe(count)
      expect(await dispatchCollections()).toBe(0)
    } finally {
      await queue.close()
    }
  })
})
