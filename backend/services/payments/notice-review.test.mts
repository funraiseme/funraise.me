import { adminOverview } from '../admin/overview.mts'
import { SESClient } from '@aws-sdk/client-ses'
import { expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { pledgeHistory } from '../accounts/pledges.mts'
import { paymentOperations } from '../admin/payments.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import { resolvePaymentNotice } from './notice-review.mts'
import { sendPaymentNotices } from './notifications.mts'

const { owner, admin, reviewer, charity, petition, dispatch, findCharge } = collectionFixture()

async function notice(nonce = 'fake-valid-nonce') {
  const card = await attachCard(owner, nonce)
  await pledgeCard(owner, card, petition, charity, 371)
  await approveCompletion(admin, petition, 'Confirmed')
  await dispatch(1)
  return { card, id: await findCharge() }
}

// Simulate an interrupted send. The API round trip loses the last three timestamp digits.
async function claim(id: string, attempt: number, minutes: number) {
  const { rows } = await write<{ claimed_at: Date }>(sql`/* interruptNoticeDelivery */
    UPDATE payment_notification_deliveries
    SET attempts = ${attempt},
      claimed_at = date_trunc('milliseconds', now()) - INTERVAL '1 minute' * ${minutes} + INTERVAL '333 microseconds'
    WHERE charge_id = ${id} AND sent_at IS NULL RETURNING claimed_at
  `)
  return rows[0].claimed_at.toISOString()
}

async function delivery(id: string) {
  const { rows } = await write(sql`/* reviewedDelivery */
    SELECT attempts, claimed_at IS NOT NULL AS claimed, sent_at IS NOT NULL AS accepted
    FROM payment_notification_deliveries WHERE charge_id = ${id}
  `)
  return rows[0]
}

test('only an administrator can resolve the stale matching attempt, including acceptance at the retry limit', async () => {
  const { id } = await notice('fake-processor-declined-visa-nonce')
  const fresh = await claim(id, 5, 1)
  expect(await resolvePaymentNotice(admin, id, 5, fresh, 'accepted', 'ses-1')).toBe(false)
  const baseline = (await adminOverview()).counts.notices
  const at = await claim(id, 5, 16)
  expect((await adminOverview()).counts.notices).toBe(baseline + 1)
  expect(await resolvePaymentNotice(admin, id, 5, 'invalid', 'accepted', 'ses-1')).toBe(false)
  expect(await resolvePaymentNotice(admin, id, 5, at, 'retry', 'ses-1')).toBe(false)
  expect(await resolvePaymentNotice(owner, id, 5, at, 'accepted', 'ses-1')).toBe(false)
  expect(await resolvePaymentNotice(admin, id, 5, at, 'accepted', 'private notes')).toBe(false)
  expect(await resolvePaymentNotice(admin, id, 4, at, 'accepted', 'ses-1')).toBe(false)
  const wrong = new Date(Date.parse(at) - 1).toISOString()
  expect(await resolvePaymentNotice(admin, id, 5, wrong, 'accepted', 'ses-1')).toBe(false)
  const review = (await paymentOperations('review')).items.find(row => row.id === id)
  expect(review?.noticeClaimedAt?.toISOString()).toBe(at)
  expect(review).toMatchObject({ noticeReviewable: true, noticeRetryAvailable: false })
  const accept = () => resolvePaymentNotice(admin, id, 5, at, 'accepted', 'ses-1')
  expect((await Promise.all([accept(), accept()])).filter(Boolean)).toHaveLength(1)
  expect(await accept()).toBe(false)
  expect((await adminOverview()).counts.notices).toBe(baseline)
  expect(await delivery(id)).toEqual({ attempts: 5, claimed: true, accepted: true })
  expect((await paymentOperations('review')).items.some(row => row.id === id)).toBe(false)
  const audit = await write(sql`/* acceptedDeliveryAudit */
    SELECT decision FROM payment_notice_reviews
    WHERE charge_id = ${id} AND attempt = 5 AND reviewed_by_user_id = ${admin}
      AND claimed_at = ${at}::timestamptz + INTERVAL '333 microseconds' AND verification_reference = 'ses-1'
  `)
  expect(audit.rows).toEqual([{ decision: 'accepted' }])
})

const snapshots = () => Promise.all([paymentAccounting(petition), pledgeHistory(owner)])

test('competing administrators cannot authorize two retries or change payment records', async () => {
  const { id } = await notice()
  const at = await claim(id, 4, 20)
  const before = await snapshots()
  const review = (await paymentOperations('review')).items.find(row => row.id === id)
  expect(review).toMatchObject({ noticeReviewable: true, noticeRetryAvailable: true })
  using send = spyOn(SESClient.prototype, 'send').mockImplementation(() => Promise.resolve({}))
  const retry = (user: string) => resolvePaymentNotice(user, id, 4, at, 'retry', 'ses-rejected')
  expect((await Promise.all([retry(admin), retry(reviewer)])).filter(Boolean)).toHaveLength(1)
  expect(await resolvePaymentNotice(admin, id, 4, at, 'accepted', 'ses-1')).toBe(false)
  expect(await sendPaymentNotices()).toBe(0)
  expect(send).not.toHaveBeenCalled()
  expect(await delivery(id)).toEqual({ attempts: 4, claimed: false, accepted: false })
  expect(await snapshots()).toEqual(before)
})

test('a delayed worker acknowledgement cannot finish a released claim and manual retry throttling requires review', async () => {
  const { card, id } = await notice()
  // Only the simulated SES transport may claim this preview fixture.
  await write(sql`/* enableMockNoticeDelivery */
    UPDATE payment_methods SET provider = 'braintree_sandbox'
    WHERE owner_user_id = ${owner} AND card_id = ${card} AND provider = 'preview'
  `)
  process.env.FUNRAISE_PREVIEW = '0'
  using log = spyOn(console, 'error').mockImplementation(() => {})
  let authorized = false
  using send = spyOn(SESClient.prototype, 'send')
    .mockImplementationOnce(async () => {
      const original = await claim(id, 1, 17)
      authorized = await resolvePaymentNotice(admin, id, 1, original, 'retry', 'ses-rejected')
      return { MessageId: 'delayed' }
    })
    .mockImplementation(() =>
      Promise.reject(Object.assign(new Error('throttled'), { name: 'Throttling' })),
    )
  expect(await sendPaymentNotices()).toBe(1)
  expect(authorized).toBe(true)
  expect(await delivery(id)).toEqual({ attempts: 1, claimed: false, accepted: false })
  expect(await sendPaymentNotices()).toBe(1)
  expect(log).toHaveBeenCalledWith('Payment notification requires review')
  expect(await delivery(id)).toEqual({ attempts: 2, claimed: true, accepted: false })
  const second = await claim(id, 2, 19)
  expect(await resolvePaymentNotice(admin, id, 2, second, 'retry', 'ses-2')).toBe(false)
  const review = (await paymentOperations('review')).items.find(row => row.id === id)
  expect(review).toMatchObject({ noticeReviewable: true, noticeRetryAvailable: false })
  expect(await sendPaymentNotices()).toBe(0)
  expect(send).toHaveBeenCalledTimes(2)
  const audit = await write(sql`/* manualRetryAudit */
    SELECT attempt, decision FROM payment_notice_reviews WHERE charge_id = ${id}
  `)
  expect(audit.rows).toEqual([{ attempt: 1, decision: 'retry' }])
})
