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
  const grantId = await approvedGrant(chargeId, 400)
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
