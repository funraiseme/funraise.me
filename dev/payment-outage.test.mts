import sql from 'sql-template-strings'
import { write } from '../backend/data-stores/psql/index.mts'
import { expect, spyOn, test } from 'bun:test'
import { openPaymentDispatcher } from '../backend/queues/payments/enqueues.mts'
import { processPaymentJob } from '../backend/workers/payments/workers.mts'
import { pledgeHistory } from '../backend/services/accounts/pledges.mts'
import { paymentAccounting } from '../backend/services/payments/accounting.mts'
import { attachCard } from '../backend/services/payments/cards.mts'
import { recordSettlement } from '../backend/services/payments/charges.mts'
import { collectionFixture } from '../backend/services/payments/collection-fixture.mts'
import { approveCompletion, requestCollection } from '../backend/services/petitions/completion.mts'
import { pledgeCard } from '../backend/services/petitions/pledge.mts'
import * as gateway from '../backend/services/payments/gateway.mts'

const { admin, owner, petition, charity, findCharge } = collectionFixture()

async function pending() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 800)
  await approveCompletion(admin, petition, 'Verified')
  await requestCollection(admin, petition)
}

async function takeJob() {
  const { queue, dispatchCollections } = openPaymentDispatcher()
  try {
    expect(await dispatchCollections()).toBe(1)
    const chargeId = await findCharge()
    const job = await queue.getJob(`charge-${chargeId}`)
    if (!job) throw new Error('Missing job')
    await job.remove()
    return { name: job.name, data: job.data }
  } finally {
    await queue.close()
  }
}

test('database connection failure and queue refusal leave the collection recoverable', async () => {
  await pending()
  const missing = new URL(process.env.DATABASE_URL ?? '')
  missing.pathname = `/voucha-tmp-absent-${Bun.randomUUIDv7()}`
  const child = Bun.spawn(['bun', 'dev/offline-dispatch.mts'], {
    stdout: 'ignore',
    stderr: 'ignore',
    env: { ...process.env, DATABASE_URL: missing.href },
  })
  expect(await child.exited).toBe(42)
  const { queue, dispatchCollections } = openPaymentDispatcher()
  try {
    using unavailable = spyOn(queue, 'addBulk').mockRejectedValue(new Error('Queue unavailable'))
    await expect(dispatchCollections()).rejects.toThrow()
    expect(unavailable).toHaveBeenCalledTimes(1)
  } finally {
    await queue.close()
  }
  const original = await findCharge()
  const job = await takeJob()
  expect(job.data).toEqual({
    chargeId: original,
    traceparent: expect.stringMatching(/^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/u),
  })
  await processPaymentJob(job)
  expect((await paymentAccounting(petition))?.charities[0].settledCents).toBe('800')
})

test('concurrent redelivery and reconciliation after a disconnect produce one sale attempt and receipt', async () => {
  await pending()
  const job = await takeJob()
  using offline = spyOn(gateway, 'chargeCard').mockRejectedValue(new Error('Gateway disconnected'))
  const attempts = await Promise.allSettled(
    Array.from({ length: 16 }, () => processPaymentJob(job)),
  )
  expect(attempts.filter(row => row.status === 'rejected')).toHaveLength(1)
  expect(offline).toHaveBeenCalledTimes(1)
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    uncertainCents: '800',
    settledCents: '0',
  })
  expect((await pledgeHistory(owner, undefined, 'receipts')).pledges).toHaveLength(0)
  const id = await findCharge()
  await Promise.all(
    Array.from({ length: 16 }, (_, i) =>
      i % 2 ? processPaymentJob(job) : recordSettlement(id, `preview-${id}`, '800'),
    ),
  )
  expect(offline).toHaveBeenCalledTimes(1)
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    uncertainCents: '0',
    settledCents: '800',
    balanceCents: '800',
  })
  expect((await pledgeHistory(owner, undefined, 'receipts')).pledges).toMatchObject([
    { status: 'settled', receiptReference: id, pledgedCents: '800' },
  ])
})

test('an interrupted worker leaves a durable claim that a replacement worker cannot charge again', async () => {
  await pending()
  const job = await takeJob()
  const id = await findCharge()
  const interrupted = Bun.spawn(['bun', 'dev/interrupted-collection.mts', id], {
    stdout: 'ignore',
    stderr: 'inherit',
    env: { ...process.env, FUNRAISE_PREVIEW: '1' },
  })
  expect(await interrupted.exited).toBe(42)
  using sale = spyOn(gateway, 'chargeCard')
  await processPaymentJob(job)
  expect(sale).not.toHaveBeenCalled()
  expect((await paymentAccounting(petition))?.charities[0].uncertainCents).toBe('800')
  await recordSettlement(id, `preview-${id}`, '800')
  await processPaymentJob(job)
  expect(sale).not.toHaveBeenCalled()
  expect((await pledgeHistory(owner, undefined, 'receipts')).pledges).toHaveLength(1)
})

test('lost Valkey delivery is rebuilt from PostgreSQL after the redelivery interval', async () => {
  await pending()
  const lost = await takeJob()
  const { queue, dispatchCollections } = openPaymentDispatcher()
  try {
    expect(await queue.getJob(`charge-${lost.data.chargeId}`)).toBeFalsy()
    expect(await dispatchCollections()).toBe(0)
    await write(
      sql`/* ageLostJob */ UPDATE payment_charges SET enqueued_at=now()-interval '6 minutes' WHERE id=${lost.data.chargeId}`,
    )
    const recovered = await takeJob()
    expect(recovered.data.chargeId).toBe(lost.data.chargeId)
    using sale = spyOn(gateway, 'chargeCard')
    await Promise.all([processPaymentJob(lost), processPaymentJob(recovered)])
    expect(sale).toHaveBeenCalledTimes(1)
    expect(await dispatchCollections()).toBe(0)
    expect((await pledgeHistory(owner, undefined, 'receipts')).pledges).toHaveLength(1)
    expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('800')
  } finally {
    await queue.close()
  }
})
