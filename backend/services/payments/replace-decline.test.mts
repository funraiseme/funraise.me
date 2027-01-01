import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { pledgeDashboard, pledgeHistory } from '../accounts/pledges.mts'
import { charityAccounting } from '../petitions/charity-accounting.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard, PledgeUnavailableError } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectPledge, recordSettlement } from './charges.mts'
import { collectionFixture } from './collection-fixture.mts'
import { openPaymentDispatcher } from '../../queues/payments/enqueues.mts'
import { openPaymentWorker } from '../../workers/payments/workers.mts'
import { requestGrant } from './grants.mts'
import { replaceDecline } from './replace-decline.mts'

const { admin, owner, charity, other, petition, dispatch, findCharge, rejectOnFailure } =
  collectionFixture()

test('competing confirmations create one new order, isolating late messages and current balances', async () => {
  const failed = await attachCard(owner, 'fake-processor-declined-visa-nonce')
  await pledgeCard(owner, failed, petition, charity, 620)
  const unknown = await attachCard(owner, 'fake-uncertain-nonce')
  await pledgeCard(owner, unknown, petition, other, 500)
  await approveCompletion(admin, petition, 'Verified')
  const processing = await pledgeDashboard(owner, undefined, 'processing')
  expect(processing.pledges).toHaveLength(2)
  expect(processing.overview.processing).toEqual({ count: 2, cents: '1120' })
  await dispatch(2)
  expect((await pledgeDashboard(owner)).overview.problems).toEqual({ count: 2, cents: '1120' })
  const declinedId = await findCharge()
  const cardId = await attachCard(owner, 'fake-valid-nonce')
  const authorization = {
    petitionId: petition,
    charityId: charity,
    declinedId,
    cardId,
    usdCents: 620,
  }
  const uncertain = await write<{ id: string }>(sql`/* findUncertain */
    SELECT id FROM payment_charges c WHERE owner_user_id=${owner} AND petition_id=${petition} AND charity_id=${other}
  `)
  await expect(
    replaceDecline(owner, {
      ...authorization,
      charityId: other,
      declinedId: uncertain.rows[0].id,
      usdCents: 500,
    }),
  ).rejects.toBeInstanceOf(PledgeUnavailableError)
  await expect(replaceDecline(admin, authorization)).rejects.toBeInstanceOf(PledgeUnavailableError)
  const race = await Promise.allSettled([
    replaceDecline(owner, authorization),
    replaceDecline(owner, authorization),
  ])
  expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  const orders = await write<{
    id: string
    state: string
    archived: boolean
  }>(sql`/* replacementOrders */
    SELECT id,state,EXISTS (
      SELECT 1 FROM decline_replacements r WHERE r.charge_id=c.id
        AND r.previous_card_id=${failed} AND r.replacement_card_id=${cardId}
    ) AS archived
    FROM payment_charges c WHERE owner_user_id=${owner} AND petition_id=${petition} AND charity_id=${charity}
    ORDER BY id LIMIT 3
  `)
  expect(orders.rows).toEqual([
    { id: declinedId, state: 'replaced', archived: true },
    { id: expect.any(String), state: 'ready', archived: false },
  ])
  const fresh = orders.rows[1].id
  await collectPledge(declinedId)
  await expect(recordSettlement(declinedId, 'late', '620')).rejects.toThrow('Settlement mismatch')
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    declinedCents: '0',
    pendingCents: '620',
    settledCents: '0',
  })
  // The initial dispatcher and worker have both stopped. A fresh dispatcher
  // finds the replacement even though collection was already marked dispatched.
  const restarted = openPaymentDispatcher()
  try {
    expect(await restarted.dispatchCollections()).toBe(1)
    expect(await restarted.dispatchCollections()).toBe(0)
  } finally {
    await restarted.queue.close()
  }
  const worker = openPaymentWorker()
  try {
    const done = Promise.withResolvers<void>()
    worker.once('completed', job => {
      if (job.data.chargeId === fresh) done.resolve()
      else done.reject(new Error('Expected the replacement order'))
    })
    rejectOnFailure(worker, done)
    await done.promise
  } finally {
    await worker.close()
  }
  await collectPledge(fresh)
  expect(await requestGrant(admin, declinedId, 1, 'no-funds')).toBeNull()
  expect(await requestGrant(admin, fresh, 620, 'approved-payment')).not.toBeNull()
  expect((await charityAccounting(charity, undefined, false))?.totals).toMatchObject({
    declinedCents: '0',
    pendingCents: '0',
    settledCents: '620',
    pledgedCents: '620',
  })
  const dashboard = await pledgeDashboard(owner)
  expect(dashboard.pledges).toHaveLength(2)
  expect(dashboard.overview).toMatchObject({
    problems: { count: 1, cents: '500' },
    receipts: { count: 1, cents: '620' },
    processing: { count: 0, cents: '0' },
  })
  expect((await pledgeHistory(owner, undefined, 'receipts')).pledges).toMatchObject([
    { receiptReference: fresh, pledgedCents: '620', currentCard: true },
  ])
  expect((await pledgeHistory(owner, undefined, 'problems')).pledges).toMatchObject([
    { status: 'uncertain', retryChargeId: null },
  ])
  expect(
    (
      await write(sql`/* separateAttemptNotices */
    SELECT charge_id FROM payment_notification_deliveries WHERE charge_id IN (${fresh},${declinedId})
  `)
    ).rowCount,
  ).toBe(2)
  const newDefault = await attachCard(owner, 'fake-valid-nonce')
  await expect(
    replaceDecline(owner, { ...authorization, cardId: newDefault, declinedId: fresh }),
  ).rejects.toBeInstanceOf(PledgeUnavailableError)
})
