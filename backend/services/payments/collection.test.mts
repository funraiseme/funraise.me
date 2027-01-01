import { adminOverview } from '../admin/overview.mts'
import { staffPetitions } from '../admin/index.mts'
import { openPaymentDispatcher } from '../../queues/payments/enqueues.mts'
import { SESClient } from '@aws-sdk/client-ses'
import { expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { createPaymentQueue } from '../../queues/payments/queues.mts'
import { PAYMENT_QUEUE } from '../../queues/payments/config.mts'
import { openPaymentWorker } from '../../workers/payments/workers.mts'
import { approveCompletion, requestCollection } from '../petitions/completion.mts'
import { pledgeCard, revokePledge } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectPledge, recordSettlement } from './charges.mts'
import { clientToken } from './gateway.mts'
import { recordDeduction } from './import.mts'
import { sendPaymentNotices } from './notifications.mts'

import { collectionFixture } from './collection-fixture.mts'
const {
  admin,
  approvedGrant,
  owner,
  charity,
  other,
  petition,
  dispatch,
  findCharge,
  file,
  rejectOnFailure,
} = collectionFixture()
test('GlideMQ charges the original card once per beneficiary only after admin dispatch', async () => {
  expect(await clientToken()).toBe('preview-only')
  await expect(attachCard(owner, 'invalid')).rejects.toThrow()
  const first = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, first, petition, charity, 1200)
  const second = await attachCard(owner, 'fake-processor-declined-visa-nonce')
  await pledgeCard(owner, second, petition, other, 500)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(2)
  const id = await findCharge()
  await collectPledge(id)
  await recordSettlement(id, `preview-${id}`, '1200')
  await expect(recordSettlement(id, 'conflicting', '1200')).rejects.toThrow()
  const notifications = await write(sql`/* previewPaymentNotifications */
    SELECT charge_id FROM payment_notification_deliveries JOIN payment_charges ON id = charge_id WHERE owner_user_id = ${owner}
  `)
  expect(notifications.rowCount).toBe(2)
  using send = spyOn(SESClient.prototype, 'send').mockImplementation(() => Promise.resolve({}))
  expect(await sendPaymentNotices()).toBe(0)
  process.env.FUNRAISE_PREVIEW = '0'
  expect(await sendPaymentNotices()).toBe(0)
  expect(send).not.toHaveBeenCalled()
  const fee = { chargeId: id, kind: 'fee', usdCents: 15, eventReference: 'test-fee' }
  const payout = {
    chargeId: id,
    grantId: await approvedGrant(id, 880, 'test-payout'),
    kind: 'payout',
    usdCents: 880,
    eventReference: 'test-payout',
  }
  const refund = { chargeId: id, kind: 'refund', usdCents: 200, eventReference: 'test-refund' }
  const dispute = { chargeId: id, kind: 'dispute', usdCents: 100, eventReference: 'test-dispute' }
  await expect(recordDeduction(owner, file(fee))).rejects.toThrow()
  await expect(recordDeduction(admin, file(fee, fee))).rejects.toThrow()
  await expect(recordDeduction(admin, file({ ...fee, kind: 'settlement' }))).rejects.toThrow()
  await expect(recordDeduction(admin, file({ ...fee, token: 'secret' }))).rejects.toThrow()
  await expect(
    recordDeduction(admin, file(fee, refund, { ...dispute, usdCents: 106 }, payout)),
  ).rejects.toThrow()
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('1200')
  const batch = file(fee, refund, dispute, payout)
  const receipt = await recordDeduction(admin, batch)
  expect(receipt.inserted).toBe(4)
  expect(await recordDeduction(admin, batch)).toMatchObject({ inserted: 0, duplicates: 4 })
  await expect(recordDeduction(admin, file({ ...fee, usdCents: 30 }))).rejects.toThrow()
  const audit = await write(sql`/* matchImportAudit */
    SELECT entry_id FROM payment_imports WHERE administrator_user_id = ${admin} AND source_sha256 = ${receipt.digest}
  `)
  expect(audit.rowCount).toBe(4)
  expect(await paymentAccounting(admin)).toBeNull()
  const totals = await paymentAccounting(petition)
  expect(totals?.activity).toEqual({
    supporters: 1,
    pledges: 2,
    settled: 1,
    withdrawn: 0,
    withdrawnCents: '0',
  })
  expect(totals?.charities[0]).toEqual({
    pledges: 1,
    pledgedCents: '1200',
    charityId: charity,
    charityName: 'Water',
    settledCents: '1200',
    feesCents: '15',
    disputesCents: '100',
    refundsCents: '200',
    payoutsCents: '880',
    linkedGrantCents: '880',
    grantMismatches: 0,
    balanceCents: '5',
    declinedCents: '0',
    uncertainCents: '0',
    pendingCents: '0',
  })
  expect(totals?.charities[1]).toMatchObject({
    declinedCents: '500',
    settledCents: '0',
    balanceCents: '0',
  })
})

test('ambiguous attempts remain frozen until matched to a verified settlement', async () => {
  const card = await attachCard(owner, 'fake-uncertain-nonce')
  await pledgeCard(owner, card, petition, charity, 999)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  const id = await findCharge()
  await collectPledge(id)
  expect((await paymentAccounting(petition))?.charities[0].uncertainCents).toBe('999')
  await expect(
    recordDeduction(admin, file({ chargeId: id, kind: 'fee', usdCents: 0, eventReference: 'bad' })),
  ).rejects.toThrow()
  await expect(
    recordDeduction(
      admin,
      file({ chargeId: id, kind: 'fee', usdCents: 5, eventReference: 'unsettled' }),
    ),
  ).rejects.toThrow()
  await expect(recordSettlement(id, '', '999')).rejects.toThrow()
  await expect(recordSettlement(id, 'resolved', '998')).rejects.toThrow()
  await recordSettlement(id, 'resolved', '999')
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('999')
})

test('worker failures and queue errors never expose gateway details', async () => {
  const queue = createPaymentQueue(PAYMENT_QUEUE)
  const worker = openPaymentWorker()
  const database = process.env.DATABASE_URL
  try {
    await worker.waitUntilReady()
    using log = spyOn(console, 'error').mockImplementation(() => {})
    queue.emit('error', new Error('sensitive queue detail'))
    worker.emit('error', new Error('sensitive worker detail'))
    const failure = Promise.withResolvers<void>()
    rejectOnFailure(worker, failure)
    const rejected = expect(failure.promise).rejects.toBeInstanceOf(Error)
    process.env.DATABASE_URL = 'postgres://localhost/production'
    await queue.add(
      'collectPledge',
      { chargeId: petition },
      { attempts: 1, removeOnFail: true, removeOnComplete: true },
    )
    await rejected
    expect(log.mock.calls).toEqual([
      ['Payment queue connection failed'],
      ['Payment worker connection failed'],
      ['Payment job failed'],
    ])
  } finally {
    process.env.DATABASE_URL = database
    await Promise.all([worker.close(), queue.close()])
  }
})

test('a lost queued job is recoverable from the same ready charge after five minutes', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 775)
  await approveCompletion(admin, petition, 'Verified')
  await requestCollection(admin, petition)
  const { queue, dispatchCollections } = openPaymentDispatcher()
  try {
    expect(await dispatchCollections()).toBe(1)
    const id = await findCharge()
    const key = `charge-${id}`
    const original = await queue.getJob(key)
    if (!original) throw new Error('Missing collection job')
    expect(original.data).toEqual({
      chargeId: id,
      traceparent: expect.stringMatching(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/u),
    })
    await original.remove()
    expect(await dispatchCollections()).toBe(0)
    await write(sql`/* expireCollectionHandoff */
      UPDATE payment_charges SET enqueued_at = now() - interval '6 minutes'
      WHERE id = ${id} AND state = 'ready'
    `)
    expect(await dispatchCollections()).toBe(1)
    const recovered = await queue.getJob(key)
    if (!recovered) throw new Error('Missing recovered collection job')
    expect(recovered.data).toEqual({
      chargeId: original.data.chargeId,
      traceparent: expect.stringMatching(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/u),
    })
    expect(recovered.data.traceparent).not.toBe(original.data.traceparent)
    await recovered.remove()
    await collectPledge(id)
    await collectPledge(id)
    expect(await dispatchCollections()).toBe(0)
    expect((await paymentAccounting(petition))?.charities[0].settledCents).toBe('775')
  } finally {
    await queue.close()
  }
})

test('staff see collection blocked by any unverified beneficiary until verification returns', async () => {
  const baseline = (await adminOverview()).counts.collection
  await approveCompletion(admin, petition, 'Verified')
  expect((await adminOverview()).counts.collection).toBe(baseline + 1)
  await write(
    sql`/* withdrawCollectionVerification */ DELETE FROM verified_charities WHERE charity_id=${charity}`,
  )
  const current = async () =>
    (await staffPetitions(null)).petitions.find(item => item.id === petition)
  expect((await current())?.unverifiedCharities).toEqual(['Water'])
  expect((await adminOverview()).counts.collection).toBe(baseline)
  await expect(requestCollection(admin, petition)).rejects.toThrow('Collection denied')
  await write(
    sql`/* restoreCollectionVerification */ INSERT INTO verified_charities (charity_id,verified_by_id) VALUES (${charity},${admin})`,
  )
  expect((await current())?.unverifiedCharities).toEqual([])
  expect((await adminOverview()).counts.collection).toBe(baseline + 1)
  await requestCollection(admin, petition)
  expect((await adminOverview()).counts.collection).toBe(baseline)
})

test('public results count a supporter once and separate withdrawn pledges', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1200)
  await pledgeCard(owner, card, petition, other, 1775)
  expect((await paymentAccounting(petition))?.activity.supporters).toBe(1)
  await revokePledge(owner, petition, charity)
  const report = await paymentAccounting(petition)
  expect(report?.activity).toEqual({
    supporters: 1,
    pledges: 1,
    settled: 0,
    withdrawn: 1,
    withdrawnCents: '1200',
  })
  expect(report?.pledgedCents).toBe('1775')
  expect(JSON.stringify(report)).not.toContain(owner)
})
