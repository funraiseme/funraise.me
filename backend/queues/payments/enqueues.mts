import type { Queue } from 'glide-mq'
import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'
import { paymentProvider } from '../../services/payments/gateway.mts'
import type { ChargeJob } from './index.mts'

async function prepareCharges() {
  await psql.write(sql`/* prepareCharges */
    INSERT INTO payment_charges (owner_id, petition_id, charity_id)
    SELECT p.owner_id, p.petition_id, p.charity_id
    FROM collection_outbox AS o
    JOIN card_pledges AS p USING (petition_id)
    JOIN payment_methods AS m USING (owner_id, card_id)
    LEFT JOIN payment_charges AS c USING (owner_id, petition_id, charity_id)
    WHERE o.dispatched_at IS NULL AND c.id IS NULL AND m.provider = ${paymentProvider()}
    ORDER BY o.requested_at, o.petition_id, p.owner_id, p.charity_id LIMIT 100
    ON CONFLICT (owner_id, petition_id, charity_id) DO NOTHING
  `)
}

async function markDispatched() {
  await psql.write(sql`/* markDispatched */
    UPDATE collection_outbox SET dispatched_at = now()
    WHERE dispatched_at IS NULL AND petition_id IN (
      SELECT o.petition_id FROM collection_outbox AS o
      WHERE o.dispatched_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM card_pledges AS p
        LEFT JOIN payment_charges AS c USING (owner_id, petition_id, charity_id)
        WHERE p.petition_id = o.petition_id AND c.enqueued_at IS NULL
      )
      ORDER BY o.requested_at, o.petition_id LIMIT 100
    )
  `)
}

export async function dispatchCollections(queue: Queue<ChargeJob, void>) {
  await prepareCharges()
  const { rows } = await psql.write<{ id: string }>(sql`/* readyCharges */
    SELECT c.id FROM payment_charges AS c
    JOIN view_collectible_charges eligible ON eligible.charge_id = c.id
    JOIN card_pledges AS p USING (owner_id, petition_id, charity_id)
    JOIN payment_methods AS m USING (owner_id, card_id)
    WHERE c.state = 'ready' AND m.provider = ${paymentProvider()}
      AND (c.enqueued_at IS NULL OR c.enqueued_at < now() - interval '5 minutes')
    ORDER BY c.enqueued_at NULLS FIRST, c.id LIMIT 100
  `)
  if (rows.length) {
    await queue.addBulk(rows.map(row => ({
      name: 'collectPledge', data: { chargeId: row.id },
      opts: {
        jobId: `charge-${row.id}`,
        attempts: 3, backoff: { type: 'exponential', delay: 1000 },
        ordering: { key: 'payment-provider', concurrency: 4, rateLimit: { max: 10, duration: 1000 } },
        removeOnComplete: true, removeOnFail: true,
      },
    })))
    const ids = rows.map(row => row.id)
    await psql.write(sql`/* rememberEnqueue */
      UPDATE payment_charges SET enqueued_at = now() WHERE id = ANY(${ids}::uuid[])
    `)
  }
  await markDispatched()
  return rows.length
}
