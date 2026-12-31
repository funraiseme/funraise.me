import { runSweepPage } from './sweep-cursor.mts'
import { SESClient } from '@aws-sdk/client-ses'
import braintree from 'braintree'
import { expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { openPaymentDispatcher } from '../../queues/payments/enqueues.mts'
import { approveCompletion, requestCollection } from '../petitions/completion.mts'
import { createPetition } from '../petitions/create.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectPledge } from './charges.mts'
import { recordDeduction } from './import.mts'
import { sendPaymentNotices } from './notifications.mts'
import { reconcileSubmitted } from './reconcile.mts'
import { reconcileRefunds } from './refunds.mts'

import { collectionFixture } from './collection-fixture.mts'
const { admin, owner, charity, other, petition, cleanPetition, dispatch, findCharge, file } =
  collectionFixture()
test('submitted sandbox payments require exact, final provider evidence and survive lookup errors', async () => {
  expect(await reconcileSubmitted(null)).toBeNull()
  expect(await reconcileRefunds(null)).toBeNull()
  const vars = ['BRAINTREE_MERCHANT_ID', 'BRAINTREE_PUBLIC_KEY', 'BRAINTREE_PRIVATE_KEY']
  const saved = vars.map(key => ({ key, value: process.env[key] }))
  try {
    process.env.FUNRAISE_PREVIEW = '0'
    for (const key of vars) process.env[key] = 'example'
    const gateway = new braintree.BraintreeGateway({
      environment: braintree.Environment.Sandbox,
      merchantId: 'example',
      publicKey: 'example',
      privateKey: 'example',
    })
    using create = spyOn(Object.getPrototypeOf(gateway.customer), 'create').mockResolvedValue({
      success: true,
      customer: { creditCards: [{ token: 'mocked' }] },
    })
    using sale = spyOn(Object.getPrototypeOf(gateway.transaction), 'sale').mockResolvedValue({
      success: true,
      transaction: { id: 'sandbox-one' },
    })
    using find = spyOn(Object.getPrototypeOf(gateway.transaction), 'find')
    const card = await attachCard(owner, 'test')
    expect(create).toHaveBeenCalledTimes(1)
    await pledgeCard(owner, card, petition, charity, 107)
    await approveCompletion(admin, petition, 'Confirmed')
    await dispatch(1)
    const id = await findCharge()
    const match = {
      id: 'sandbox-one',
      orderId: id,
      type: 'sale',
      currencyIsoCode: 'USD',
      amount: '1.07',
    }
    using log = spyOn(console, 'error').mockImplementation(() => {})
    find
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ ...match, status: 'settling' })
      .mockResolvedValueOnce({ ...match, status: 'settled' })
    await reconcileSubmitted(null)
    expect(log).toHaveBeenCalledWith('Payment settlement lookup failed')
    await reconcileSubmitted(null)
    expect((await paymentAccounting(petition))?.charities[0].pendingCents).toBe('107')
    // A worker can stop after settlement commits but before it checkpoints the batch.
    await expect(
      runSweepPage('settlements', async (after, through) => {
        await reconcileSubmitted(after, through)
        throw new Error('Interrupted after settlement')
      }),
    ).rejects.toThrow('Interrupted after settlement')
    await runSweepPage('settlements', reconcileSubmitted)
    expect((await paymentAccounting(petition))?.charities[0].settledCents).toBe('107')
    expect(sale).toHaveBeenCalledTimes(1)
    expect(find).toHaveBeenCalledTimes(3)
    using send = spyOn(SESClient.prototype, 'send').mockImplementation(() =>
      Promise.resolve({ MessageId: 'local' }),
    )
    expect(
      (await Promise.all([sendPaymentNotices(), sendPaymentNotices()])).toSorted((a, b) => a - b),
    ).toEqual([0, 1])
    expect(send).toHaveBeenCalledTimes(1)
    const sent = JSON.stringify(send.mock.calls[0])
    expect(sent).toContain('payments@example.test')
    expect(sent).toContain('Recibo de pago de prueba')
    expect(sent).toContain('1,07 USD para una subvención a Water')
    expect(sent).toContain(id)
    expect(sent).not.toContain('sandbox-one')
    expect(await sendPaymentNotices()).toBe(0)
    const refunds = ['part-one', 'part-two']
    const credit = {
      type: 'credit',
      refundedTransactionId: match.id,
      currencyIsoCode: 'USD',
      status: 'settled',
    }
    find
      .mockRejectedValueOnce(new Error('transient failure'))
      .mockImplementation((reference: string) =>
        Promise.resolve(
          reference === match.id
            ? { ...match, status: 'settled', refundIds: refunds }
            : { ...credit, id: reference, amount: reference === 'part-one' ? '0.40' : '0.35' },
        ),
      )
    await reconcileRefunds(null)
    expect(log).toHaveBeenCalledWith('Sandbox refund lookup failed')
    const imported = { chargeId: id, kind: 'refund', usdCents: 40, eventReference: 'part-one' }
    await expect(
      recordDeduction(admin, file({ ...imported, eventReference: 'custom' })),
    ).rejects.toThrow()
    await expect(recordDeduction(admin, file({ ...imported, usdCents: 39 }))).rejects.toThrow()
    expect(await recordDeduction(admin, file(imported))).toMatchObject({ inserted: 1 })
    await Promise.all([reconcileRefunds(null), reconcileRefunds(null)])
    const automatic = { ...imported, eventReference: 'part-two', usdCents: 35 }
    expect(await recordDeduction(admin, file(automatic))).toMatchObject({
      inserted: 0,
      duplicates: 1,
    })
    expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
      refundsCents: '75',
      balanceCents: '32',
    })
    refunds.pop()
    await reconcileRefunds(null)
    const reviews = await write(sql`/* inspectRefundReview */
      SELECT reason FROM payment_refund_reviews WHERE charge_id = ${id}
    `)
    expect(reviews.rows).toEqual([{ reason: 'ledger' }])
    refunds.push('part-two')
    find.mockClear()
    await reconcileRefunds(null)
    expect(find).not.toHaveBeenCalled()
    await expect(recordDeduction(admin, file(automatic))).rejects.toThrow()
    expect(sale).toHaveBeenCalledTimes(1)
    const secondary = Bun.randomUUIDv7()
    await using tx = await beginTransaction()
    await createPetition(tx, {
      id: secondary,
      authorId: owner,
      title: 'Second request',
      charityIds: [charity, other],
    })
    await tx.commit()
    try {
      sale.mockImplementation(({ orderId }: { orderId: string }) =>
        Promise.resolve({ success: true, transaction: { id: `sandbox-${orderId}` } }),
      )
      await pledgeCard(owner, card, secondary, charity, 500)
      await pledgeCard(owner, card, secondary, other, 250)
      await approveCompletion(admin, secondary, 'Verified')
      await dispatch(2, secondary)
      find.mockImplementation((reference: string) =>
        Promise.resolve({
          ...match,
          id: reference,
          orderId: reference.slice('sandbox-'.length),
          amount: '5.00',
          status: 'settlement_declined',
        }),
      )
      await reconcileSubmitted(null)
      const totals = await paymentAccounting(secondary)
      expect(totals?.charities[0].declinedCents).toBe('500')
      expect(totals?.charities[1].uncertainCents).toBe('250')
      expect(totals?.charities[1].settledCents).toBe('0')
      send.mockImplementationOnce(() =>
        Promise.reject(Object.assign(new Error('private'), { name: 'Throttling' })),
      )
      expect(await sendPaymentNotices()).toBe(1)
      expect(await sendPaymentNotices()).toBe(0)
      const scheduled = await write(sql`/* makePaymentRetryDue */
        UPDATE payment_notification_deliveries AS n SET next_attempt_at = now() FROM payment_charges AS c
        WHERE c.id = n.charge_id AND c.petition_id = ${secondary}
          AND n.attempts = 1 AND n.claimed_at IS NULL AND n.next_attempt_at > now()
      `)
      expect(scheduled.rowCount).toBe(1)
      send.mockImplementationOnce(() => Promise.reject(new Error('private')))
      expect(await sendPaymentNotices()).toBe(1)
      expect(log).toHaveBeenCalledWith('Payment notification requires review')
      expect(await sendPaymentNotices()).toBe(0)
      expect(send).toHaveBeenCalledTimes(3)
      expect(JSON.stringify(send.mock.calls[2])).toContain('Pago de prueba rechazado')
      const sentRows = await write(sql`/* acceptedPaymentMessages */
        SELECT n.charge_id FROM payment_notification_deliveries n
        JOIN payment_charges c ON c.id = n.charge_id WHERE c.owner_user_id = ${owner} AND sent_at IS NOT NULL
      `)
      expect(sentRows.rows).toEqual([{ charge_id: id }])
    } finally {
      await cleanPetition(secondary)
    }
  } finally {
    for (const { key, value } of saved) {
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
  }
})

test('revoking verification after collection is requested prevents even an already delivered charge job', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1950)
  await approveCompletion(admin, petition, 'The action is complete.')
  await requestCollection(admin, petition)
  await write(
    sql`/* revokeBeforeClaim */ DELETE FROM verified_charities WHERE charity_id = ${charity}`,
  )
  const { queue, dispatchCollections } = openPaymentDispatcher()
  try {
    expect(await dispatchCollections()).toBe(0)
    const id = await findCharge()
    await collectPledge(id)
    const totals = await paymentAccounting(petition)
    expect(totals?.charities[0]).toMatchObject({
      pendingCents: '1950',
      settledCents: '0',
      uncertainCents: '0',
    })
    await write(sql`/* restoreBeforeClaim */
      INSERT INTO verified_charities (charity_id, verified_by_id) VALUES (${charity}, ${admin})
    `)
    await collectPledge(id)
    expect((await paymentAccounting(petition))?.charities[0].settledCents).toBe('1950')
  } finally {
    await queue.close()
  }
})
