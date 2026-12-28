import braintree from 'braintree'
import { reconcileSubmitted } from './reconcile.mts'
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'
import { dispatchCollections } from '../../queues/payments/enqueues.mts'
import { openPaymentQueue } from '../../queues/payments/index.mts'
import { openPaymentWorker } from '../../workers/payments/index.mts'
import { approveCompletion, requestCollection } from '../petitions/completion.mts'
import { createPetition } from '../petitions/create.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { recordDeduction } from './import.mts'
import { collectPledge, recordSettlement } from './charges.mts'
import { clientToken, paymentProvider } from './gateway.mts'

const admin = '019d0300-0000-7000-8000-000000000001'
const owner = '019d0300-0000-7000-8000-000000000002'
const charity = '019d0300-0000-7000-8000-000000000003'
const other = '019d0300-0000-7000-8000-000000000004'
const petition = '019d0300-0000-7000-8000-000000000005'
const priorPreview = process.env.FUNRAISE_PREVIEW

beforeEach(async () => {
  process.env.FUNRAISE_PREVIEW = '1'
  if (paymentProvider() !== 'preview') throw new Error('Payment tests require a preview database')
  await using tx = await psql.beginTransaction()
  await tx(sql`/* seedPaymentUsers */ INSERT INTO users (id, role) VALUES (${admin},'admin'), (${owner},'member')`)
  await tx(sql`/* seedPaymentTopics */ INSERT INTO topics (id, type, name)
    VALUES (${charity},'charity','Water'), (${other},'charity','Shelter')`)
  await tx(sql`/* verifyPaymentTopics */ INSERT INTO verified_charities (charity_id, verified_by_id)
    VALUES (${charity}, ${admin}), (${other}, ${admin})`)
  await createPetition(tx, { id: petition, authorId: owner, title: 'Complete action', charityIds: [charity, other] })
  await tx.commit()
})

async function cleanPetition(target: string) {
  await using tx = await psql.beginTransaction()
  await tx(sql`/* cleanPaymentAudit */ DELETE FROM payment_imports WHERE entry_id IN (
    SELECT e.id FROM payment_entries AS e JOIN payment_charges AS c ON c.id = e.charge_id
    WHERE c.petition_id = ${target}
  )`)
  await tx(sql`/* cleanPaymentEntries */ DELETE FROM payment_entries WHERE charge_id IN (
    SELECT id FROM payment_charges WHERE petition_id = ${target}
  )`)
  await tx(sql`/* cleanPaymentCharges */ DELETE FROM payment_charges WHERE petition_id = ${target}`)
  await tx(sql`/* cleanPaymentRequests */ DELETE FROM collection_outbox WHERE petition_id = ${target}`)
  await tx(sql`/* cleanPaymentCompletions */ DELETE FROM completions WHERE petition_id = ${target}`)
  await tx(sql`/* cleanPaymentPledges */ DELETE FROM card_pledges WHERE petition_id = ${target}`)
  await tx(sql`/* cleanPaymentPetition */ DELETE FROM posts WHERE id = ${target}`)
  await tx.commit()
}

afterEach(async () => {
  if (priorPreview === undefined) Reflect.deleteProperty(process.env, 'FUNRAISE_PREVIEW')
  else process.env.FUNRAISE_PREVIEW = priorPreview
  await cleanPetition(petition)
  await using tx = await psql.beginTransaction()
  await tx(sql`/* cleanPaymentCards */ DELETE FROM saved_cards WHERE owner_id = ${owner}`)
  await tx(sql`/* cleanPaymentVerifications */ DELETE FROM verified_charities WHERE verified_by_id = ${admin}`)
  await tx(sql`/* cleanPaymentTopics */ DELETE FROM topics WHERE id IN (${charity}, ${other})`)
  await tx(sql`/* cleanPaymentUsers */ DELETE FROM users WHERE id IN (${admin}, ${owner})`)
  await tx.commit()
})

async function dispatch(count: number, target = petition) {
  const queue = openPaymentQueue()
  const worker = openPaymentWorker()
  const done = Promise.withResolvers<void>()
  try {
    await worker.waitUntilReady()
    const completed = new Set<string>()
    worker.on('completed', job => {
      completed.add(job.data.chargeId)
      if (completed.size === count) done.resolve()
    })
    worker.once('failed', () => done.reject(new Error('Collection failed')))
    expect(await dispatchCollections(queue)).toBe(0)
    await requestCollection(admin, target)
    expect(await dispatchCollections(queue)).toBe(count)
    await done.promise
    expect(await dispatchCollections(queue)).toBe(0)
  } finally {
    await Promise.all([worker.close(), queue.close()])
  }
}

async function findCharge() {
  const result = await psql.write<{ id: string }>(sql`/* paymentTestCharge */
    SELECT id FROM payment_charges WHERE owner_id = ${owner} AND petition_id = ${petition} AND charity_id = ${charity}
  `)
  return result.rows[0].id
}

function file(...events: unknown[]) {
  return new TextEncoder().encode(JSON.stringify(events))
}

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
  const fee = { chargeId: id, kind: 'fee', usdCents: 15, eventReference: 'test-fee' }
  const payout = { chargeId: id, kind: 'payout', usdCents: 880, eventReference: 'test-payout' }
  const refund = { chargeId: id, kind: 'refund', usdCents: 200, eventReference: 'test-refund' }
  const dispute = { chargeId: id, kind: 'dispute', usdCents: 100, eventReference: 'test-dispute' }
  await expect(recordDeduction(owner, file(fee))).rejects.toThrow()
  await expect(recordDeduction(admin, file(fee, fee))).rejects.toThrow()
  await expect(recordDeduction(admin, file({ ...fee, kind: 'settlement' }))).rejects.toThrow()
  await expect(recordDeduction(admin, file({ ...fee, token: 'secret' }))).rejects.toThrow()
  await expect(recordDeduction(admin, file(fee, refund, dispute, { ...payout, usdCents: 886 }))).rejects.toThrow()
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('1200')
  const batch = file(fee, refund, dispute, payout)
  const receipt = await recordDeduction(admin, batch)
  expect(receipt.inserted).toBe(4)
  expect(await recordDeduction(admin, batch)).toMatchObject({ inserted: 0, duplicates: 4 })
  await expect(recordDeduction(admin, file({ ...fee, usdCents: 30 }))).rejects.toThrow()
  const audit = await psql.write(sql`/* matchImportAudit */
    SELECT entry_id FROM payment_imports WHERE administrator_id = ${admin} AND source_sha256 = ${receipt.digest}
  `)
  expect(audit.rowCount).toBe(4)
  expect(await paymentAccounting(admin)).toBeNull()
  const totals = await paymentAccounting(petition)
  expect(totals?.charities[0]).toEqual({
    charityId: charity, charityName: 'Water', settledCents: '1200', feesCents: '15',
    disputesCents: '100', refundsCents: '200', payoutsCents: '880', balanceCents: '5',
    declinedCents: '0', uncertainCents: '0', pendingCents: '0',
  })
  expect(totals?.charities[1]).toMatchObject({ declinedCents: '500', settledCents: '0', balanceCents: '0' })
})

test('ambiguous attempts remain frozen until matched to a verified settlement', async () => {
  const card = await attachCard(owner, 'fake-uncertain-nonce')
  await pledgeCard(owner, card, petition, charity, 999)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  const id = await findCharge()
  await collectPledge(id)
  expect((await paymentAccounting(petition))?.charities[0].uncertainCents).toBe('999')
  await expect(recordDeduction(admin, file({ chargeId: id, kind: 'fee', usdCents: 0, eventReference: 'bad' }))).rejects.toThrow()
  await expect(recordDeduction(admin, file({ chargeId: id, kind: 'fee', usdCents: 5, eventReference: 'unsettled' }))).rejects.toThrow()
  await expect(recordSettlement(id, '', '999')).rejects.toThrow()
  await expect(recordSettlement(id, 'resolved', '998')).rejects.toThrow()
  await recordSettlement(id, 'resolved', '999')
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('999')
})

test('worker failures and queue errors never expose gateway details', async () => {
  const queue = openPaymentQueue()
  const worker = openPaymentWorker()
  const database = process.env.DATABASE_URL
  try {
    await worker.waitUntilReady()
    using log = spyOn(console, 'error').mockImplementation(() => {})
    queue.emit('error', new Error('sensitive queue detail'))
    worker.emit('error', new Error('sensitive worker detail'))
    const failure = Promise.withResolvers<Error>()
    worker.once('failed', (_, error) => failure.resolve(error))
    process.env.DATABASE_URL = 'postgres://localhost/production'
    await queue.add('collectPledge', { chargeId: petition }, { attempts: 1, removeOnFail: true })
    expect(await failure.promise).toBeInstanceOf(Error)
    expect(log.mock.calls).toEqual([
      ['Payment queue connection failed'], ['Payment worker connection failed'], ['Payment job failed'],
    ])
  } finally {
    process.env.DATABASE_URL = database
    await Promise.all([worker.close(), queue.close()])
  }
})

test('submitted sandbox payments require exact, final provider evidence and survive lookup errors', async () => {
  expect(await reconcileSubmitted(null)).toBeNull()
  const vars = ['BRAINTREE_MERCHANT_ID', 'BRAINTREE_PUBLIC_KEY', 'BRAINTREE_PRIVATE_KEY']
  const saved = vars.map(key => ({ key, value: process.env[key] }))
  try {
    process.env.FUNRAISE_PREVIEW = '0'
    for (const key of vars) process.env[key] = 'example'
    const gateway = new braintree.BraintreeGateway({
      environment: braintree.Environment.Sandbox, merchantId: 'example', publicKey: 'example', privateKey: 'example',
    })
    using create = spyOn(Object.getPrototypeOf(gateway.customer), 'create')
      .mockResolvedValue({ success: true, customer: { creditCards: [{ token: 'mocked' }] } })
    using sale = spyOn(Object.getPrototypeOf(gateway.transaction), 'sale')
      .mockResolvedValue({ success: true, transaction: { id: 'sandbox-one' } })
    using find = spyOn(Object.getPrototypeOf(gateway.transaction), 'find')
    const card = await attachCard(owner, 'test')
    expect(create).toHaveBeenCalledTimes(1)
    await pledgeCard(owner, card, petition, charity, 107)
    await approveCompletion(admin, petition, 'Confirmed')
    await dispatch(1)
    const id = await findCharge()
    const match = { id: 'sandbox-one', orderId: id, type: 'sale', currencyIsoCode: 'USD', amount: '1.07' }
    using log = spyOn(console, 'error').mockImplementation(() => {})
    find.mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ ...match, status: 'settling' })
      .mockResolvedValueOnce({ ...match, status: 'settled' })
    await reconcileSubmitted(null)
    expect(log).toHaveBeenCalledWith('Payment settlement lookup failed')
    await reconcileSubmitted(null)
    expect((await paymentAccounting(petition))?.charities[0].pendingCents).toBe('107')
    await reconcileSubmitted(null)
    await reconcileSubmitted(null)
    expect((await paymentAccounting(petition))?.charities[0].settledCents).toBe('107')
    expect(sale).toHaveBeenCalledTimes(1)
    expect(find).toHaveBeenCalledTimes(3)
    const secondary = Bun.randomUUIDv7()
    await using tx = await psql.beginTransaction()
    await createPetition(tx, { id: secondary, authorId: owner, title: 'Second request', charityIds: [charity, other] })
    await tx.commit()
    try {
      sale.mockImplementation(({ orderId }: { orderId: string }) =>
        Promise.resolve({ success: true, transaction: { id: 'sandbox-' + orderId } }))
      await pledgeCard(owner, card, secondary, charity, 500)
      await pledgeCard(owner, card, secondary, other, 250)
      await approveCompletion(admin, secondary, 'Verified')
      await dispatch(2, secondary)
      find.mockImplementation((reference: string) => Promise.resolve({
        ...match, id: reference, orderId: reference.slice('sandbox-'.length),
        amount: '5.00', status: 'settlement_declined',
      }))
      await reconcileSubmitted(null)
      const totals = await paymentAccounting(secondary)
      expect(totals?.charities[0].declinedCents).toBe('500')
      expect(totals?.charities[1].uncertainCents).toBe('250')
      expect(totals?.charities[1].settledCents).toBe('0')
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
