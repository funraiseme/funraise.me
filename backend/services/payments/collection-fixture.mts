import { afterEach, beforeEach, expect } from 'bun:test'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { openPaymentDispatcher } from '../../queues/payments/enqueues.mts'
import { openPaymentWorker } from '../../workers/payments/workers.mts'
import { requestCollection } from '../petitions/completion.mts'
import { createPetition } from '../petitions/create.mts'
import { paymentProvider } from './gateway.mts'
import { decideGrant, requestGrant, startGrantTransfer } from './grants.mts'

function rejectOnFailure(
  worker: ReturnType<typeof openPaymentWorker>,
  done: PromiseWithResolvers<void>,
) {
  worker.once('failed', (_, error) => done.reject(error))
}

export function collectionFixture() {
  const admin = '019d0300-0000-7000-8000-000000000001'
  const owner = '019d0300-0000-7000-8000-000000000002'
  const charity = '019d0300-0000-7000-8000-000000000003'
  const other = '019d0300-0000-7000-8000-000000000004'
  const petition = '019d0300-0000-7000-8000-000000000005'
  const reviewer = '019d0300-0000-7000-8000-000000000006'
  const priorConfiguration = process.env.SES_CONFIGURATION_SET
  const priorSender = process.env.EMAIL_FROM
  const priorPreview = process.env.FUNRAISE_PREVIEW

  beforeEach(async () => {
    process.env.SES_CONFIGURATION_SET = 'test-notices'
    process.env.EMAIL_FROM = 'noreply@example.test'
    process.env.FUNRAISE_PREVIEW = '1'
    if (paymentProvider() !== 'preview') throw new Error('Payment tests require a preview database')
    await using tx = await beginTransaction()
    const verified = await tx(sql`/* seedPaymentFixture */
      WITH accounts AS (
        INSERT INTO users (id, role) VALUES (${admin},'admin'), (${owner},'member'), (${reviewer},'admin')
      ), address AS (
        INSERT INTO user_emails (user_id, address, locale) VALUES (${owner}, 'payments@example.test', 'es')
      ), charities AS (
        INSERT INTO topics (id, type, name) VALUES (${charity},'charity','Water'), (${other},'charity','Shelter')
        RETURNING id
      )
      INSERT INTO verified_charities (charity_id, verified_by_id) SELECT id, ${admin} FROM charities
    `)
    expect(verified.rowCount).toBe(2)
    await createPetition(tx, {
      id: petition,
      authorId: owner,
      title: 'Complete action',
      charityIds: [charity, other],
    })
    await tx.commit()
  })

  afterEach(async () => {
    if (priorConfiguration === undefined)
      Reflect.deleteProperty(process.env, 'SES_CONFIGURATION_SET')
    else process.env.SES_CONFIGURATION_SET = priorConfiguration
    if (priorSender === undefined) Reflect.deleteProperty(process.env, 'EMAIL_FROM')
    else process.env.EMAIL_FROM = priorSender
    if (priorPreview === undefined) Reflect.deleteProperty(process.env, 'FUNRAISE_PREVIEW')
    else process.env.FUNRAISE_PREVIEW = priorPreview
    await cleanPetition(petition)
    await write(sql`/* cleanPaymentFixture */
      WITH cards AS (
        DELETE FROM saved_cards WHERE owner_user_id = ${owner}
      ), verified AS (
        DELETE FROM verified_charities WHERE verified_by_id = ${admin}
      ), removed AS (
        DELETE FROM topics WHERE id IN (${charity}, ${other})
      )
      DELETE FROM users WHERE id IN (${admin}, ${owner}, ${reviewer})
    `)
  })

  async function dispatch(count: number, target = petition) {
    const { queue, dispatchCollections } = openPaymentDispatcher()
    const worker = openPaymentWorker()
    const done = Promise.withResolvers<void>()
    try {
      await worker.waitUntilReady()
      const completed = new Set<string>()
      worker.on('completed', job => {
        completed.add(job.data.chargeId)
        if (completed.size === count) done.resolve()
      })
      rejectOnFailure(worker, done)
      expect(await dispatchCollections()).toBe(0)
      await requestCollection(admin, target)
      expect(await dispatchCollections()).toBe(count)
      await done.promise
      expect(await dispatchCollections()).toBe(0)
    } finally {
      await Promise.all([worker.close(), queue.close()])
    }
  }

  async function findCharge() {
    const result = await write<{ id: string }>(sql`/* paymentTestCharge */
    SELECT id FROM payment_charges WHERE owner_user_id = ${owner} AND petition_id = ${petition} AND charity_id = ${charity}
  `)
    return result.rows[0].id
  }

  async function approvedGrant(chargeId: string, cents: number, transfer?: string) {
    const id = await requestGrant(reviewer, chargeId, cents, 'bank-check-1')
    if (!id) throw new Error('Grant request unavailable')
    expect(await decideGrant(admin, chargeId, id, 'approve')).toBe(true)
    if (transfer) expect(await startGrantTransfer(admin, chargeId, id, transfer)).toBe(true)
    return id
  }

  return {
    admin,
    reviewer,
    approvedGrant,
    owner,
    charity,
    other,
    petition,
    cleanPetition,
    dispatch,
    findCharge,
    file,
    rejectOnFailure,
  }
}

async function cleanPetition(target: string) {
  await write(sql`/* cleanPaymentDecisions */
    WITH charges AS (
      SELECT id FROM payment_charges WHERE petition_id = ${target}
    ), withdrawals AS (
      DELETE FROM revoked_pledges WHERE petition_id = ${target}
    ), refunds AS (
      DELETE FROM refund_releases WHERE charge_id IN (SELECT id FROM charges)
    ), releases AS (
      DELETE FROM dispute_releases WHERE charge_id IN (SELECT id FROM charges)
    )
    DELETE FROM grant_requests WHERE charge_id IN (SELECT id FROM charges)
  `)
  await write(sql`/* cleanPaymentPetition */
    WITH charges AS (
      DELETE FROM payment_charges WHERE petition_id = ${target} RETURNING id
    ), entries AS (
      DELETE FROM payment_entries WHERE charge_id IN (SELECT id FROM charges) RETURNING id
    ), audit AS (
      DELETE FROM payment_imports WHERE entry_id IN (SELECT id FROM entries)
    ), requests AS (
      DELETE FROM collection_requests WHERE petition_id = ${target}
    ), decisions AS (
      DELETE FROM petition_completions WHERE petition_id = ${target}
    ), pledges AS (
      DELETE FROM card_pledges WHERE petition_id = ${target}
    )
    DELETE FROM posts WHERE id = ${target}
  `)
}

function file(...events: unknown[]) {
  return new TextEncoder().encode(JSON.stringify(events))
}
