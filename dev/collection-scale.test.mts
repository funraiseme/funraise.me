import { expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../backend/data-stores/psql/index.mts'
import { openPaymentDispatcher } from '../backend/queues/payments/enqueues.mts'
import { openPaymentWorker } from '../backend/workers/payments/workers.mts'
import { paymentOperations } from '../backend/services/admin/payments.mts'
import * as chargesService from '../backend/services/payments/charges.mts'
import { pledgeHistory } from '../backend/services/accounts/pledges.mts'
import { paymentAccounting } from '../backend/services/payments/accounting.mts'
import { attachCard } from '../backend/services/payments/cards.mts'
import { collectionFixture } from '../backend/services/payments/collection-fixture.mts'
import * as gateway from '../backend/services/payments/gateway.mts'
import { compareStatement } from '../backend/services/payments/statement.mts'
import { approveCompletion, requestCollection } from '../backend/services/petitions/completion.mts'
import { createPetition } from '../backend/services/petitions/create.mts'
import { pledgeCard } from '../backend/services/petitions/pledge.mts'
import { withLoadDonors } from './load-donors.mts'

const { admin, owner, petition, charity, other, cleanPetition, rejectOnFailure } =
  collectionFixture()

async function startCollection(id: string) {
  await approveCompletion(admin, id, 'Verified')
  await requestCollection(admin, id)
}

async function inWaves<T>(items: T[], run: (item: T) => Promise<void>, offset = 0): Promise<void> {
  if (offset >= items.length) return
  await Promise.all(items.slice(offset, offset + 32).map(run))
  return inWaves(items, run, offset + 32)
}

async function verifyPending(ids: string[]) {
  const { rowCount } = await write(sql`/* verifyPendingCollections */
    SELECT petition_id FROM collection_requests WHERE petition_id = ANY(${ids}::uuid[])
    AND dispatched_at IS NULL LIMIT 2`)
  expect(rowCount).toBe(ids.length)
}

async function dispatchAfterLostAcknowledgement(second: string) {
  const { queue, dispatchCollections } = openPaymentDispatcher()
  const accepted = openPaymentDispatcher().queue
  try {
    using interrupted = spyOn(queue, 'addBulk').mockImplementationOnce(async batch => {
      await accepted.addBulk(batch)
      throw new Error('Acknowledgement lost')
    })
    await expect(dispatchCollections()).rejects.toThrow('Acknowledgement lost')
    expect(interrupted).toHaveBeenCalledTimes(1)
    for (const job of interrupted.mock.calls[0][0]) {
      expect(job.name).toBe('collectPledge')
      expect(job.data).toStrictEqual({
        chargeId: expect.any(String),
        traceparent: expect.any(String),
      })
      expect(job.opts?.jobId).toBe(`charge-${job.data.chargeId}`)
      expect(job.opts?.ordering).toEqual({
        key: 'payment-provider',
        concurrency: 4,
        rateLimit: { max: 10, duration: 1000 },
      })
    }
    // A temporarily ineligible beneficiary keeps ready, unacknowledged jobs pending.
    await write(
      sql`/* pauseScaleBeneficiaries */ DELETE FROM verified_charities WHERE charity_id IN (${charity},${other})`,
    )
    expect(await dispatchCollections()).toBe(0)
    await verifyPending([petition, second])
    await write(sql`/* restoreScaleBeneficiaries */ INSERT INTO verified_charities (charity_id,verified_by_id)
      VALUES (${charity},${admin}),(${other},${admin})`)
  } finally {
    await Promise.all([queue.close(), accepted.close()])
  }
}

async function drainBothPetitions() {
  const { queue, dispatchCollections } = openPaymentDispatcher()
  const done = Promise.withResolvers<void>()
  const completed = new Set<string>()
  let running = 0
  let peak = 0
  const { collectPledge } = chargesService
  // Separate workers can deliver lifecycle events out of order. Measure actual overlapping calls.
  using claims = spyOn(chargesService, 'collectPledge').mockImplementation(async id => {
    running++
    peak = Math.max(peak, running)
    try {
      return await collectPledge(id)
    } finally {
      running--
    }
  })
  const workers = [openPaymentWorker(), openPaymentWorker()]
  try {
    for (const worker of workers) {
      worker.on('completed', job => {
        completed.add(job.data.chargeId)
        if (completed.size === 40) done.resolve()
      })
      rejectOnFailure(worker, done)
    }
    await Promise.all(workers.map(worker => worker.waitUntilReady()))
    // All accepted jobs finish before the dispatcher recovers.
    await done.promise
    expect(peak).toBeLessThanOrEqual(4)
    expect(claims).toHaveBeenCalledTimes(40)
    expect(await dispatchCollections()).toBe(0)
  } finally {
    await Promise.all([...workers.map(worker => worker.close()), queue.close()])
  }
}

test('two simultaneous petitions finalize after a lost queue acknowledgement without duplicate sales', async () => {
  const second = Bun.randomUUIDv7()
  await using tx = await beginTransaction()
  await createPetition(tx, {
    id: second,
    authorId: owner,
    title: 'Another action',
    charityIds: [charity, other],
  })
  await tx.commit()
  await withLoadDonors(10, async donors => {
    try {
      await inWaves(donors, async donor => {
        const card = await attachCard(donor, 'fake-valid-nonce')
        await Promise.all([
          pledgeCard(donor, card, petition, charity, 100),
          pledgeCard(donor, card, petition, other, 200),
          pledgeCard(donor, card, second, charity, 300),
          pledgeCard(donor, card, second, other, 400),
        ])
      })
      await Promise.all([startCollection(petition), startCollection(second)])
      using sales = spyOn(gateway, 'chargeCard')
      await dispatchAfterLostAcknowledgement(second)
      await drainBothPetitions()
      expect(sales).toHaveBeenCalledTimes(40)
      const finalized = await write(sql`/* finalizedLostAcknowledgements */
        SELECT petition_id FROM collection_requests WHERE petition_id IN (${petition},${second})
        AND dispatched_at IS NOT NULL LIMIT 2`)
      expect(finalized.rowCount).toBe(2)
      const totals = await Promise.all([paymentAccounting(petition), paymentAccounting(second)])
      expect(totals.map(report => report?.charities.map(item => item.balanceCents))).toEqual([
        ['1000', '2000'],
        ['3000', '4000'],
      ])
      await inWaves(donors, async donor => {
        const history = await pledgeHistory(donor, undefined, 'receipts')
        expect(history.pledges.map(row => row.pledgedCents).toSorted()).toEqual([
          '100',
          '200',
          '300',
          '400',
        ])
      })
    } finally {
      await Promise.all([cleanPetition(petition), cleanPetition(second)])
    }
  })
})

async function collectPages(dispatch: () => Promise<number>, sizes: number[]): Promise<void> {
  if (!sizes.length) return
  expect(await dispatch()).toBe(sizes[0])
  return collectPages(dispatch, sizes.slice(1))
}

async function uncertainBatch() {
  const { queue, dispatchCollections } = openPaymentDispatcher()
  try {
    // The earlier test exercises GlideMQ. Capture delivery here so 512 recovery
    // attempts can race independently of the provider's throttled lane.
    using batches = spyOn(queue, 'addBulk').mockResolvedValue([])
    expect(await dispatchCollections()).toBe(100)
    // The 412 unprepared pledges have no payment_charges row yet.
    await verifyPending([petition])
    await collectPages(dispatchCollections, [100, 100, 100, 100, 12, 0])
    const { rows } = await write<{ id: string; charity_id: string }>(sql`/* scaleChargeIds */
      SELECT id, charity_id FROM payment_charges WHERE petition_id=${petition} ORDER BY id LIMIT 513`)
    expect(rows).toHaveLength(512)
    const delivered = batches.mock.calls.flatMap(([batch]) => batch.map(job => job.data.chargeId))
    expect(delivered.toSorted()).toEqual(rows.map(row => row.id))
    await inWaves(delivered, chargesService.collectPledge)
    return rows
  } finally {
    await queue.close()
  }
}

test('512 unresolved sales reconcile across three pages while settlements race duplicate deliveries', async () => {
  await withLoadDonors(256, async donors => {
    try {
      await inWaves(donors, async donor => {
        const card = await attachCard(donor, 'fake-uncertain-nonce')
        await Promise.all([
          pledgeCard(donor, card, petition, charity, 110),
          pledgeCard(donor, card, petition, other, 220),
        ])
      })
      await startCollection(petition)
      using sales = spyOn(gateway, 'chargeCard')
      const charges = await uncertainBatch()
      const entries = charges.map(({ id, charity_id }) => ({
        eventReference: `settlement:preview-${id}`,
        charityId: charity_id,
        kind: 'settlement',
        usdCents: charity_id === charity ? 110 : 220,
      }))
      const first = await compareStatement(petition, entries)
      if (typeof first === 'string' || !('nextCursor' in first) || !first.nextCursor)
        throw new Error('Missing first discrepancy page')
      expect(first.totalDiscrepancies).toBe(512)
      const second = await compareStatement(petition, entries, first.nextCursor)
      if (typeof second === 'string' || !('nextCursor' in second) || !second.nextCursor)
        throw new Error('Missing second discrepancy page')
      const third = await compareStatement(petition, entries, second.nextCursor)
      if (typeof third === 'string' || !('nextCursor' in third))
        throw new Error('Missing final discrepancy page')
      expect(third.nextCursor).toBeNull()
      const missing = [...first.discrepancies, ...second.discrepancies, ...third.discrepancies]
      expect(missing.map(row => row.eventReference)).toEqual(entries.map(row => row.eventReference))
      expect(missing.every(row => row.issues.join() === 'missing')).toBe(true)
      expect((await paymentAccounting(petition))?.charities.map(row => row.uncertainCents)).toEqual(
        ['28160', '56320'],
      )
      expect((await pledgeHistory(donors[0], undefined, 'receipts')).pledges).toHaveLength(0)
      await inWaves(charges, async ({ id, charity_id }) => {
        const settle = () =>
          chargesService.recordSettlement(
            id,
            `preview-${id}`,
            charity_id === charity ? '110' : '220',
          )
        await Promise.all([settle(), settle(), chargesService.collectPledge(id)])
      })
      expect(sales).toHaveBeenCalledTimes(512)
      expect(await compareStatement(petition, entries, first.nextCursor)).toBe('stale')
      expect(await compareStatement(petition, entries)).toEqual({ matched: 512, discrepancies: [] })
      const firstPage = await paymentOperations('settled')
      if (!firstPage.nextCursor) throw new Error('Expected a second settled payment page')
      const next = await paymentOperations('settled', firstPage.nextCursor)
      const combined = [...firstPage.items, ...next.items]
      expect(combined.map(item => item.id)).toEqual(
        charges
          .slice(-60)
          .toReversed()
          .map(row => row.id),
      )
      for (const item of combined) {
        expect(item.availableCents).toBe(item.cents)
        expect(item.cents).toBe(item.charity === 'Water' ? '110' : '220')
      }
      expect((await paymentAccounting(petition))?.charities).toMatchObject([
        { charityId: charity, uncertainCents: '0', balanceCents: '28160' },
        { charityId: other, uncertainCents: '0', balanceCents: '56320' },
      ])
      await inWaves(donors, async donor => {
        const history = await pledgeHistory(donor, undefined, 'receipts')
        expect(history.pledges.map(row => row.pledgedCents).toSorted()).toEqual(['110', '220'])
      })
    } finally {
      await cleanPetition(petition)
    }
  })
})
