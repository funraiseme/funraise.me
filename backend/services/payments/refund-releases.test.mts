import { afterEach, expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { pledgeHistory } from '../accounts/pledges.mts'
import { paymentOperations } from '../admin/payments.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import { sandbox } from './gateway.mts'
import { requestGrant } from './grants.mts'
import { decideRefundRelease, requestRefundRelease } from './refund-releases.mts'
import { reconcileRefunds } from './refunds.mts'

const { owner, admin, reviewer, charity, petition, dispatch, findCharge, approvedGrant } =
  collectionFixture()

const credentials = ['BRAINTREE_MERCHANT_ID', 'BRAINTREE_PUBLIC_KEY', 'BRAINTREE_PRIVATE_KEY']
const previous = new Map(credentials.map(name => [name, process.env[name]]))
afterEach(() => {
  for (const [name, original] of previous) {
    if (original === undefined) Reflect.deleteProperty(process.env, name)
    else process.env[name] = original
  }
})

async function settledSale() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 907)
  await approveCompletion(admin, petition, 'Confirmed')
  await dispatch(1)
  const id = await findCharge()
  // Route a synthetic settled charge through the sandbox lookup without vaulting a real card.
  await write(sql`/* useMockRefundProcessor */
    UPDATE payment_methods SET provider = 'braintree_sandbox'
    WHERE owner_user_id = ${owner} AND card_id = ${card} AND provider = 'preview'
  `)
  process.env.FUNRAISE_PREVIEW = '0'
  for (const name of credentials) process.env[name] = 'example'
  const sale = {
    id: `preview-${id}`,
    orderId: id,
    amount: '9.07',
    type: 'sale',
    currencyIsoCode: 'USD',
    status: 'settled',
    disputes: [],
  }
  const credit = {
    id: 'credit-first',
    amount: '1.03',
    type: 'credit',
    currencyIsoCode: 'USD',
    status: 'settled',
    refundedTransactionId: sale.id,
  }
  return { id, sale, credit }
}

async function heldCharge(id: string) {
  return (await paymentOperations('refunds')).items.find(row => row.id === id)
}

test('independent refund approval reconciles only missing credits once and preserves the dispute hold', async () => {
  const { id, sale, credit } = await settledSale()
  const second = { ...credit, id: 'credit-second', amount: '0.99' }
  const evidence = { ...sale, refundIds: [credit.id, second.id] }
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using find = spyOn(Object.getPrototypeOf(sandbox().transaction), 'find')
    .mockResolvedValueOnce({ ...sale, refundIds: [credit.id] })
    .mockResolvedValueOnce(credit)
    .mockResolvedValueOnce({ ...sale, disputes: [{ status: 'open' }], refundIds: [] })
    .mockImplementation((reference: string) =>
      Promise.resolve(reference === sale.id ? evidence : reference === credit.id ? credit : second),
    )
  await reconcileRefunds(null)
  await reconcileRefunds(null)
  expect(log).toHaveBeenCalledWith('Sandbox refund requires review')
  expect((await heldCharge(id))?.refundReview).toBe('ledger')
  expect(await requestRefundRelease(owner, id, 'case-42')).toBeNull()
  expect(await requestRefundRelease(admin, id, 'invalid reference')).toBeNull()
  const request = await requestRefundRelease(admin, id, 'case-42')
  if (!request) throw new Error('Expected a verified proposal')
  expect((await heldCharge(id))?.refundRequest).toEqual({
    id: request,
    requestedBy: admin,
    stale: false,
    verificationReference: 'case-42',
    refundCents: '202',
  })
  expect(await requestRefundRelease(reviewer, id, 'case-43')).toBeNull()
  expect(await decideRefundRelease(admin, id, request, 'approve')).toBe(false)
  expect(await decideRefundRelease(owner, id, request, 'approve')).toBe(false)
  expect(await decideRefundRelease(owner, id, request, 'cancel')).toBe(false)
  expect((await paymentAccounting(petition))?.charities[0].refundsCents).toBe('103')
  const approve = () => decideRefundRelease(reviewer, id, request, 'approve')
  await write(sql`/* revokeRefundProposer */ UPDATE users SET role='member' WHERE id=${admin}`)
  expect(await approve()).toBe(false)
  expect((await heldCharge(id))?.refundRequest?.id).toBe(request)
  expect((await pledgeHistory(owner)).pledges[0].refundedCents).toBe('103')
  await write(sql`/* restoreRefundProposer */ UPDATE users SET role='admin' WHERE id=${admin}`)
  expect(await approve()).toBe(false)
  expect((await heldCharge(id))?.refundRequest?.stale).toBe(true)
  expect(await decideRefundRelease(reviewer, id, request, 'cancel')).toBe(true)
  const replacement = await requestRefundRelease(admin, id, 'case-42')
  if (!replacement) throw new Error('Expected fresh proposal')
  const accept = () => decideRefundRelease(reviewer, id, replacement, 'approve')
  expect((await Promise.all([accept(), accept()])).filter(Boolean)).toHaveLength(1)
  expect(await accept()).toBe(false)
  expect(await heldCharge(id)).toBeUndefined()
  expect((await paymentOperations('disputes')).items.some(row => row.id === id)).toBe(true)
  expect(await requestGrant(admin, id, 100, 'grant-check')).toBeNull()
  const [accounting, history] = await Promise.all([
    paymentAccounting(petition),
    pledgeHistory(owner),
  ])
  expect(accounting?.charities[0]).toMatchObject({
    settledCents: '907',
    refundsCents: '202',
    balanceCents: '705',
  })
  expect(history.pledges).toMatchObject([
    { petitionId: petition, charityId: charity, refundedCents: '202' },
  ])
  expect(JSON.stringify([accounting, history])).not.toContain('case-42')
  expect(find).toHaveBeenCalledWith(second.id)
  const audit = await write(sql`/* approvedRefundAudit */
    SELECT verification_reference FROM refund_releases
    WHERE id = ${replacement} AND charge_id = ${id} AND requested_by_user_id = ${admin}
      AND approved_by_user_id = ${reviewer} AND approved_at IS NOT NULL AND cancelled_at IS NULL
  `)
  expect(audit.rows).toEqual([{ verification_reference: 'case-42' }])
})

test('incomplete or changing evidence keeps a refund quarantined until the pending request is cancelled', async () => {
  const { id, sale, credit } = await settledSale()
  const valid = { ...sale, refundIds: [credit.id] }
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using find = spyOn(Object.getPrototypeOf(sandbox().transaction), 'find')
    .mockRejectedValue(new Error('Unexpected provider call'))
    .mockResolvedValueOnce({ ...sale, refundIds: [credit.id, credit.id] })
  await reconcileRefunds(null)
  expect(log).toHaveBeenCalledWith('Sandbox refund requires review')
  const propose = () => requestRefundRelease(admin, id, 'case-17')
  find.mockRejectedValueOnce(new Error('Provider unavailable'))
  expect(await propose()).toBeNull()
  find.mockResolvedValueOnce(sale)
  expect(await propose()).toBeNull()
  find.mockResolvedValueOnce(valid).mockResolvedValueOnce({ ...credit, status: 'settling' })
  expect(await propose()).toBeNull()
  find.mockResolvedValueOnce(valid).mockResolvedValueOnce(credit)
  const request = await propose()
  if (!request) throw new Error('Expected a verified proposal')
  const approve = () => decideRefundRelease(reviewer, id, request, 'approve')
  find.mockRejectedValueOnce(new Error('Provider unavailable'))
  expect(await approve()).toBe(false)
  find.mockResolvedValueOnce(valid).mockResolvedValueOnce({ ...credit, amount: '1.02' })
  expect(await approve()).toBe(false)
  // A replacement transaction with the same total is still different evidence.
  find
    .mockResolvedValueOnce({ ...sale, refundIds: ['replacement'] })
    .mockResolvedValueOnce({ ...credit, id: 'replacement' })
  expect(await approve()).toBe(false)
  expect((await heldCharge(id))?.refundRequest?.id).toBe(request)
  expect(await decideRefundRelease(admin, id, request, 'cancel')).toBe(true)
  expect((await heldCharge(id))?.refundRequest).toBeNull()
  find.mockResolvedValueOnce(valid).mockResolvedValueOnce(credit)
  expect(await approve()).toBe(false)
  expect((await paymentAccounting(petition))?.charities[0].refundsCents).toBe('0')
  const audit = await write(sql`/* cancelledRefundAudit */
    SELECT id FROM refund_releases WHERE id = ${request} AND cancelled_by_user_id = ${admin}
      AND cancelled_at IS NOT NULL AND approved_at IS NULL
  `)
  expect(audit.rows).toEqual([{ id: request }])
})

test('conflicting recorded credits cannot be released or overwritten by a new processor amount', async () => {
  const { id, sale, credit } = await settledSale()
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using find = spyOn(Object.getPrototypeOf(sandbox().transaction), 'find')
    .mockResolvedValueOnce({ ...sale, refundIds: [credit.id] })
    .mockResolvedValueOnce(credit)
    .mockImplementation((reference: string) =>
      Promise.resolve(
        reference === sale.id ? { ...sale, refundIds: [credit.id] } : { ...credit, amount: '1.04' },
      ),
    )
  await reconcileRefunds(null)
  await reconcileRefunds(null)
  expect(log).toHaveBeenCalledWith('Sandbox refund requires review')
  expect(await requestRefundRelease(admin, id, 'case-18')).toBeNull()
  expect(find).toHaveBeenCalledTimes(6)
  expect((await heldCharge(id))?.refundReview).toBe('ledger')
  expect((await pledgeHistory(owner)).pledges[0].refundedCents).toBe('103')
  expect(await requestGrant(reviewer, id, 100, 'grant-check')).toBeNull()
})

test('a ledger conflict discovered during approval rolls back the decision and every new credit', async () => {
  const { id, sale, credit } = await settledSale()
  const second = { ...credit, id: 'credit-later' }
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using find = spyOn(Object.getPrototypeOf(sandbox().transaction), 'find')
    .mockResolvedValueOnce({ ...sale, amount: '8.00' })
    .mockImplementation((reference: string) =>
      Promise.resolve(
        reference === sale.id
          ? { ...sale, refundIds: [credit.id, second.id] }
          : reference === credit.id
            ? credit
            : second,
      ),
    )
  await reconcileRefunds(null)
  expect(log).toHaveBeenCalledWith('Sandbox refund requires review')
  const request = await requestRefundRelease(admin, id, 'case-late')
  if (!request) throw new Error('Expected a verified proposal')
  await write(sql`/* conflictingRefundFixture */
    INSERT INTO payment_entries (charge_id, kind, usd_minor_units, event_reference)
    VALUES (${id}, 'refund', 61, 'adjustment:credit-later')
  `)
  expect(await decideRefundRelease(reviewer, id, request, 'approve')).toBe(false)
  expect(find).toHaveBeenCalledTimes(7)
  expect((await heldCharge(id))?.refundRequest?.id).toBe(request)
  expect((await paymentAccounting(petition))?.charities[0].refundsCents).toBe('61')
  expect((await pledgeHistory(owner)).pledges[0].refundedCents).toBe('61')
})

test('automatic refunds cannot consume a reserved grant reference or post a partial batch', async () => {
  const { id, sale, credit } = await settledSale()
  const second = { ...credit, id: 'already-reserved' }
  await approvedGrant(id, 250, second.id)
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using find = spyOn(Object.getPrototypeOf(sandbox().transaction), 'find').mockImplementation(
    (reference: string) =>
      Promise.resolve(
        reference === sale.id
          ? { ...sale, refundIds: [credit.id, second.id] }
          : reference === credit.id
            ? credit
            : second,
      ),
  )
  await reconcileRefunds(null)
  expect((await heldCharge(id))?.refundReview).toBe('ledger')
  expect(log).toHaveBeenCalledWith('Sandbox refund requires review')
  expect(find).toHaveBeenCalledWith(second.id)
  expect(await requestRefundRelease(admin, id, 'verify-reservation')).toBeNull()
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    balanceCents: '907',
    refundsCents: '0',
    payoutsCents: '0',
  })
  expect((await pledgeHistory(owner)).pledges[0].refundedCents).toBe('0')
})
