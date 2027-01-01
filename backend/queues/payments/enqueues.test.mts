import { expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import * as database from '../../data-stores/psql/index.mts'
import { collectionFixture } from '../../services/payments/collection-fixture.mts'
import { attachCard } from '../../services/payments/cards.mts'
import { approveCompletion, requestCollection } from '../../services/petitions/completion.mts'
import { pledgeCard } from '../../services/petitions/pledge.mts'
import { openPaymentDispatcher } from './enqueues.mts'

const { admin, owner, petition, charity, findCharge } = collectionFixture()

async function waitForConflict(pid: number, remaining: number): Promise<void> {
  const blocked = await database.write(sql`/* observeChargeContention */
    SELECT 1 FROM pg_stat_activity
    WHERE datname=current_database() AND ${pid}=ANY(pg_blocking_pids(pid)) LIMIT 1
  `)
  if (blocked.rowCount) return
  if (!remaining) throw new Error('Dispatcher did not contend for the current charge')
  return waitForConflict(pid, remaining - 1)
}

test('dispatch stops on any charge constraint other than a competing current order', async () => {
  const { queue, dispatchCollections } = openPaymentDispatcher()
  try {
    const conflict = Object.assign(new Error('Unexpected conflict'), {
      constraint: 'payment_charges_pkey',
    })
    using prepare = spyOn(database, 'write').mockRejectedValueOnce(conflict)
    await expect(dispatchCollections()).rejects.toBe(conflict)
    expect(prepare).toHaveBeenCalledTimes(1)
  } finally {
    await queue.close()
  }
})

test('a dispatcher racing an uncommitted charge enqueues the winning order exactly once', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 800)
  await approveCompletion(admin, petition, 'Verified')
  await requestCollection(admin, petition)
  const { queue, dispatchCollections } = openPaymentDispatcher()
  try {
    await using tx = await database.beginTransaction()
    const {
      rows: [winner],
    } = await tx<{ id: string; pid: number }>(sql`/* holdInitialCharge */
      INSERT INTO payment_charges(owner_user_id,petition_id,charity_id)
      VALUES (${owner},${petition},${charity}) RETURNING id,pg_backend_pid() AS pid
    `)
    const result = dispatchCollections()
    await waitForConflict(winner.pid, 500)
    await tx.commit()
    expect(await result).toBe(1)
    expect(await findCharge()).toBe(winner.id)
    const job = await queue.getJob(`charge-${winner.id}`)
    expect(job?.data.chargeId).toBe(winner.id)
    await job?.remove()
    expect(await dispatchCollections()).toBe(0)
  } finally {
    await queue.close()
  }
})
