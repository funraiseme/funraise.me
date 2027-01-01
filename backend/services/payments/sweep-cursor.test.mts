import { sweepHealth } from './sweep-health.mts'
import { paymentQueueOptions, PAYMENT_QUEUE } from '../../queues/payments/config.mts'
import { sessionValkeyClient } from '../../data-stores/valkey/clients.mts'
import { expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { attachCard } from './cards.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { collectionFixture } from './collection-fixture.mts'
import { reconcileStatements } from './statement-sweep.mts'
import { runSweepPage } from './sweep-cursor.mts'

const { admin, owner, charity, petition, dispatch, findCharge } = collectionFixture()

async function addReports(count: number) {
  const { rows } = await write<{ post_id: string }>(sql`/* seedSweepReports */
    WITH created AS (
      INSERT INTO posts (id,type,author_user_id,title,first_charity_id)
      SELECT uuidv7(),'petition',${owner},'Sweep test',${charity} FROM generate_series(1,${count}::int)
      RETURNING id
    ), beneficiaries AS (
      INSERT INTO petition_charities (petition_id,charity_id) SELECT id,${charity} FROM created
    )
    INSERT INTO verified_statements (post_id,administrator_user_id,statement_sha256)
    SELECT id,${admin},encode(sha256(convert_to('[]','UTF8')),'hex') FROM created ORDER BY id
    RETURNING post_id
  `)
  return rows.map(row => row.post_id).toSorted()
}

// Preview petitions may already sort above the fixed collection fixture.
async function newestReport() {
  const [id] = await addReports(1)
  return {
    id,
    async [Symbol.asyncDispose]() {
      await write(sql`/* clearNewestReport */ DELETE FROM posts WHERE id=${id}`)
    },
  }
}

async function position() {
  const { rows } = await write(sql`/* readSweepPosition */
    SELECT cursor_record_key, sweep_upper_bound_record_key FROM payment_sweep_cursors WHERE sweep_name='statements'
  `)
  return rows[0]
}

test('a new statement sweep resumes the committed page, then wraps before later inserts', async () => {
  const initial = await addReports(33)
  try {
    await runSweepPage('statements', reconcileStatements)
    const saved = { cursor_record_key: initial[31], sweep_upper_bound_record_key: initial[32] }
    expect(await position()).toEqual(saved)
    const page = (await sweepHealth()).find(row => row.name === 'statements')
    expect(page).toEqual({
      name: 'statements',
      scanSeconds: expect.any(Number),
      checkpointSeconds: expect.any(Number),
      stalled: false,
    })
    const key = `funraise:health:${paymentQueueOptions(PAYMENT_QUEUE).name}:sweep:statements`
    const stale = String(Date.now() - 45 * 60_000)
    await sessionValkeyClient.set(key, stale)
    await expect(
      runSweepPage('statements', async () => {
        throw new Error('Interrupted')
      }),
    ).rejects.toThrow('Interrupted')
    expect(await position()).toEqual(saved)
    await expect(runSweepPage('statements', async after => after)).rejects.toThrow(
      'failed to advance',
    )
    await expect(runSweepPage('statements', async () => initial[30])).rejects.toThrow(
      'failed to advance',
    )
    expect(await position()).toEqual(saved)
    expect(await sessionValkeyClient.get(key)).toBe(stale)
    expect((await sweepHealth()).find(row => row.name === 'statements')?.stalled).toBe(true)
    const newer = await addReports(32)
    await runSweepPage('statements', reconcileStatements)
    expect(await position()).toEqual({
      cursor_record_key: null,
      sweep_upper_bound_record_key: null,
    })
    expect((await sweepHealth()).find(row => row.name === 'statements')).toMatchObject({
      checkpointSeconds: null,
      stalled: false,
    })
    await runSweepPage('statements', reconcileStatements)
    expect(await position()).toEqual({
      cursor_record_key: initial[31],
      sweep_upper_bound_record_key: newer[31],
    })
  } finally {
    await write(sql`/* clearSweepPosition */
      UPDATE payment_sweep_cursors SET cursor_record_key=NULL,sweep_upper_bound_record_key=NULL WHERE sweep_name='statements'
    `)
    await write(sql`/* clearSweepReports */
      DELETE FROM posts WHERE author_user_id=${owner} AND title='Sweep test'
    `)
  }
})

test('a slow worker cannot rewind a competing worker after it finishes a complete pass', async () => {
  await using report = await newestReport()
  await runSweepPage('statements', async (cursor, through) => {
    expect(cursor).toBeNull()
    expect(through).toBe(report.id)
    await runSweepPage('statements', async () => owner)
    await runSweepPage('statements', async after => {
      expect(after).toBe(owner)
      return report.id
    })
    return owner
  })
  expect(await position()).toEqual({ cursor_record_key: null, sweep_upper_bound_record_key: null })
})

test('payment cursors use charge IDs and never advance the statement sweep', async () => {
  const key = `funraise:health:${paymentQueueOptions(PAYMENT_QUEUE).name}:sweep:settlements`
  await sessionValkeyClient.expire(key, 0)
  expect((await sweepHealth()).find(row => row.name === 'settlements')).toMatchObject({
    scanSeconds: null,
    stalled: true,
  })
  await runSweepPage('settlements', async () => {
    throw new Error('Nothing to scan')
  })
  expect((await sweepHealth()).find(row => row.name === 'settlements')).toEqual({
    name: 'settlements',
    checkpointSeconds: null,
    scanSeconds: expect.any(Number),
    stalled: false,
  })
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 107)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  const charge = await findCharge()
  await runSweepPage('refunds', async (after, through) => {
    expect(after).toBeNull()
    expect(through).toBe(charge)
    return null
  })
  expect(await position()).toEqual({ cursor_record_key: null, sweep_upper_bound_record_key: null })
})

test('a failed activity report leaves the completed page committed for the next worker', async () => {
  await using report = await newestReport()
  using signal = spyOn(console, 'error').mockImplementation(() => {})
  using unavailable = spyOn(sessionValkeyClient, 'set').mockRejectedValueOnce(
    new Error('private detail'),
  )
  try {
    await runSweepPage('statements', async () => owner)
    expect(unavailable).toHaveBeenCalledTimes(1)
    expect(signal.mock.calls).toEqual([['Payment scan activity report unavailable']])
    expect(await position()).toEqual({
      cursor_record_key: owner,
      sweep_upper_bound_record_key: report.id,
    })
  } finally {
    await runSweepPage('statements', async () => null)
  }
})
