import { requestRelease, decideRelease } from './disputes.mts'
import { paymentOperations } from '../admin/payments.mts'
import { afterEach, expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { pledgeHistory } from '../accounts/pledges.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import { sandbox } from './gateway.mts'
import { decideGrant, requestGrant } from './grants.mts'
import { recordDeduction } from './import.mts'
import { reconcileRefunds } from './refunds.mts'

const { admin, reviewer, owner, charity, petition, dispatch, findCharge, approvedGrant, file } =
  collectionFixture()

const keys = ['BRAINTREE_MERCHANT_ID', 'BRAINTREE_PUBLIC_KEY', 'BRAINTREE_PRIVATE_KEY']
const saved = keys.map(key => ({ key, value: process.env[key] }))
afterEach(() => {
  for (const { key, value } of saved) {
    if (value === undefined) Reflect.deleteProperty(process.env, key)
    else process.env[key] = value
  }
})

async function settledDonation() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1000)
  await approveCompletion(admin, petition, 'Confirmed')
  await dispatch(1)
  const chargeId = await findCharge()
  const updated = await write(sql`/* sandboxDisputeFixture */
    UPDATE payment_methods SET provider = 'braintree_sandbox'
    WHERE owner_user_id = ${owner} AND card_id = ${card} AND provider = 'preview'
  `)
  expect(updated.rowCount).toBe(1)
  process.env.FUNRAISE_PREVIEW = '0'
  for (const key of keys) process.env[key] = 'example'
  return {
    id: `preview-${chargeId}`,
    orderId: chargeId,
    amount: '10.00',
    currencyIsoCode: 'USD',
    type: 'sale',
    status: 'settled',
  }
}

async function heldSince(chargeId: string) {
  const { rows } = await write<{ at: string | null }>(sql`/* chargeDisputeTimestamp */
    SELECT created_at::text AS at FROM payment_dispute_reviews WHERE charge_id = ${chargeId}
  `)
  return rows[0]?.at ?? null
}

test('a verified dispute stops grants while refunds still reach the public balance and donor history', async () => {
  const sale = await settledDonation()
  const chargeId = sale.orderId
  using find = spyOn(Object.getPrototypeOf(sandbox().transaction), 'find')
    .mockRejectedValue(new Error('Unexpected provider request'))
    .mockResolvedValueOnce({
      ...sale,
      disputes: [],
    })
  await reconcileRefunds(null)
  expect(await heldSince(chargeId)).toBeNull()
  const proposal = await requestGrant(admin, chargeId, 400, 'review-1')
  if (!proposal) throw new Error('Expected an eligible grant')
  const evidence = { ...sale, disputes: [{ status: 'open' }], refundIds: ['credit-1'] }
  const credit = {
    type: 'credit',
    id: 'credit-1',
    refundedTransactionId: sale.id,
    amount: '2.00',
    currencyIsoCode: 'USD',
    status: 'settled',
  }
  using log = spyOn(console, 'error').mockImplementation(() => {})
  find.mockResolvedValueOnce(evidence).mockRejectedValueOnce(new Error('Credit lookup failed'))
  await reconcileRefunds(null)
  expect(log).toHaveBeenCalledWith('Sandbox refund lookup failed')
  expect((await paymentAccounting(petition))?.charities[0].refundsCents).toBe('0')
  const held = await heldSince(chargeId)
  expect(held).not.toBeNull()
  for (const { items } of await Promise.all([
    paymentOperations('disputes'),
    paymentOperations('review'),
  ])) {
    expect(items.filter(item => item.id === chargeId)).toMatchObject([{ disputeHeld: true }])
  }
  expect(await decideGrant(reviewer, chargeId, proposal, 'approve')).toBe(false)
  expect(await decideGrant(admin, chargeId, proposal, 'cancel')).toBe(true)
  find
    .mockResolvedValueOnce(evidence)
    .mockResolvedValueOnce(credit)
    .mockResolvedValueOnce({ ...evidence, disputes: [] })
    .mockResolvedValueOnce(credit)
  await reconcileRefunds(null)
  await reconcileRefunds(null)
  expect(await heldSince(chargeId)).toBe(held)
  expect(await requestGrant(admin, chargeId, 100, 'review-2')).toBeNull()
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    settledCents: '1000',
    refundsCents: '200',
    balanceCents: '800',
    disputesCents: '0',
    payoutsCents: '0',
  })
  expect((await pledgeHistory(owner)).pledges).toMatchObject([
    { petitionId: petition, charityId: charity, refundedCents: '200' },
  ])
})

test('a malformed dispute hold survives a rejected mixed import and blocks an already approved payout', async () => {
  const sale = await settledDonation()
  const chargeId = sale.orderId
  const grantId = await approvedGrant(chargeId, 400, 'transfer-2')
  using find = spyOn(Object.getPrototypeOf(sandbox().transaction), 'find')
    .mockRejectedValue(new Error('Unexpected provider request'))
    .mockResolvedValueOnce({ ...sale, disputes: null, refundIds: ['credit-2'] })
    .mockResolvedValueOnce({
      type: 'credit',
      id: 'credit-2',
      refundedTransactionId: sale.id,
      amount: '1.00',
      currencyIsoCode: 'USD',
      status: 'settled',
    })
  const payout = { chargeId, grantId, kind: 'payout', usdCents: 400, eventReference: 'transfer-2' }
  const refund = { chargeId, kind: 'refund', usdCents: 100, eventReference: 'credit-2' }
  await expect(recordDeduction(admin, file(refund, payout))).rejects.toThrow()
  expect(find).toHaveBeenCalledTimes(2)
  expect(await heldSince(chargeId)).not.toBeNull()
  await expect(recordDeduction(admin, file(payout))).rejects.toThrow()
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    balanceCents: '1000',
    refundsCents: '0',
    disputesCents: '0',
    payoutsCents: '0',
  })
})

async function reviewFor(id: string) {
  const row = (await paymentOperations('disputes')).items.find(item => item.id === id)
  if (!row?.disputeReview) throw new Error('Expected a dispute hold')
  return row.disputeReview
}

test('only a second administrator can release a verified hold once and the ledger stays unchanged', async () => {
  const sale = await settledDonation()
  const id = sale.orderId
  const before = await paymentAccounting(petition)
  const history = await pledgeHistory(owner)
  const open = { ...sale, disputes: [{ status: 'open' }] }
  const clear = { ...sale, disputes: [] }
  using find = spyOn(Object.getPrototypeOf(sandbox().transaction), 'find')
    .mockResolvedValueOnce(open)
    .mockResolvedValueOnce(sale)
    .mockResolvedValueOnce(clear)
    .mockResolvedValueOnce(open)
  await reconcileRefunds(null)
  const review = (await reviewFor(id)).id
  await reconcileRefunds(null)
  expect(await requestRelease(admin, id, review, 'case-7')).toBeNull()
  await reconcileRefunds(null)
  expect(await requestRelease(owner, id, review, 'case-7')).toBeNull()
  expect(await requestRelease(admin, id, review, 'private details')).toBeNull()
  expect(await requestRelease(admin, id, petition, 'case-7')).toBeNull()
  const requests = await Promise.all([
    requestRelease(admin, id, review, 'case-7'),
    requestRelease(admin, id, review, 'case-7'),
  ])
  const request = requests.find(value => value !== null)
  if (!request) throw new Error('Expected a release request')
  expect(requests).toContain(null)
  expect(await decideRelease(admin, id, review, request, 'approve')).toBe(false)
  expect(await decideRelease(owner, id, review, request, 'approve')).toBe(false)
  expect(await decideRelease(reviewer, id, petition, request, 'approve')).toBe(false)
  expect(await requestGrant(admin, id, 100, 'verification')).toBeNull()
  const approve = () => decideRelease(reviewer, id, review, request, 'approve')
  await write(sql`/* revokeDisputeProposer */ UPDATE users SET role='member' WHERE id=${admin}`)
  expect(await approve()).toBe(false)
  expect(await heldSince(id)).not.toBeNull()
  await write(sql`/* restoreDisputeProposer */ UPDATE users SET role='admin' WHERE id=${admin}`)
  expect(await approve()).toBe(false)
  expect((await reviewFor(id)).request?.stale).toBe(true)
  expect(await decideRelease(reviewer, id, review, request, 'cancel')).toBe(true)
  const replacement = await requestRelease(admin, id, review, 'case-7')
  if (!replacement) throw new Error('Expected fresh proposal')
  const accept = () => decideRelease(reviewer, id, review, replacement, 'approve')
  expect((await Promise.all([accept(), accept()])).filter(Boolean)).toHaveLength(1)
  expect(await heldSince(id)).toBeNull()
  const record = await write(sql`/* releasedDisputeAudit */
    SELECT verification_reference FROM dispute_releases
    WHERE id = ${replacement} AND charge_id = ${id} AND requested_by_user_id = ${admin}
      AND approved_by_user_id = ${reviewer} AND approved_at IS NOT NULL AND cancelled_at IS NULL
  `)
  expect(record.rows).toEqual([{ verification_reference: 'case-7' }])
  expect(await paymentAccounting(petition)).toEqual(before)
  expect(await pledgeHistory(owner)).toEqual(history)
  expect(await requestGrant(admin, id, 100, 'verification')).not.toBeNull()
  await reconcileRefunds(null)
  expect(find).toHaveBeenCalledTimes(4)
  expect((await reviewFor(id)).id).not.toBe(review)
  expect(await accept()).toBe(false)
})

test('a delayed empty response and a later clear observation cannot revive a stale proposal', async () => {
  const sale = await settledDonation()
  const id = sale.orderId
  const open = { ...sale, disputes: [{ status: 'open' }] }
  const clear = { ...sale, disputes: [] }
  const started = Promise.withResolvers<void>()
  const delayed = Promise.withResolvers<typeof clear>()
  using find = spyOn(Object.getPrototypeOf(sandbox().transaction), 'find')
    .mockResolvedValueOnce(open)
    .mockResolvedValueOnce(clear)
    .mockImplementationOnce(() => {
      started.resolve()
      return delayed.promise
    })
    .mockResolvedValueOnce(open)
    .mockResolvedValueOnce(clear)
  await reconcileRefunds(null)
  await reconcileRefunds(null)
  const review = (await reviewFor(id)).id
  const request = await requestRelease(admin, id, review, 'case-9')
  if (!request) throw new Error('Expected a release request')
  const older = reconcileRefunds(null)
  await started.promise
  await reconcileRefunds(null)
  delayed.resolve(clear)
  await older
  const result = await write(sql`/* staleDisputeEvidence */
    SELECT id FROM dispute_observations WHERE charge_id = ${id} AND cleared_at IS NULL
  `)
  expect(result.rowCount).toBe(1)
  await reconcileRefunds(null)
  expect(find).toHaveBeenCalledTimes(5)
  expect((await reviewFor(id)).clear).toBe(false)
  expect(await decideRelease(reviewer, id, review, request, 'approve')).toBe(false)
  expect(await decideRelease(admin, id, review, request, 'cancel')).toBe(true)
  expect((await reviewFor(id)).clear).toBe(true)
  expect(await requestRelease(admin, id, review, 'case-10')).not.toBeNull()
})
