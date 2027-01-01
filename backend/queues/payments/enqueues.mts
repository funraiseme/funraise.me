import { PAYMENT_QUEUE } from './config.mts'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { paymentProvider } from '../../services/payments/gateway.mts'
import { createChargeBatch, createPaymentQueue } from './queues.mts'

async function prepareCharges() {
  try {
    await write(sql`/* prepareCharges */
    WITH pending AS (
    SELECT p.owner_user_id, p.petition_id, p.charity_id
    FROM collection_requests AS o
    JOIN card_pledges AS p USING (petition_id)
    JOIN payment_methods AS m USING (owner_user_id, card_id)
    LEFT JOIN payment_charges AS c USING (owner_user_id, petition_id, charity_id)
    WHERE o.dispatched_at IS NULL AND c.id IS NULL AND m.provider = ${paymentProvider()}
    ORDER BY o.requested_at, o.petition_id, p.owner_user_id, p.charity_id LIMIT 100
    )
    INSERT INTO payment_charges (owner_user_id, petition_id, charity_id)
    SELECT owner_user_id, petition_id, charity_id FROM pending
    ORDER BY owner_user_id, petition_id, charity_id
  `)
  } catch (err) {
    // Concurrent dispatchers may select the same absent charge. The winning
    // batch is durable. Any other pending pledges remain visible next sweep.
    if (!(
      err instanceof Error &&
      'constraint' in err &&
      err.constraint === 'uq_payment_charges__current'
    ))
      throw err
  }
}

async function markDispatched() {
  await write(sql`/* markDispatched */
    UPDATE collection_requests SET dispatched_at = now()
    WHERE dispatched_at IS NULL AND petition_id IN (
      SELECT o.petition_id FROM collection_requests AS o
      WHERE o.dispatched_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM card_pledges AS p
        LEFT JOIN payment_charges AS c USING (owner_user_id, petition_id, charity_id)
        -- A worker claim proves delivery even if the dispatcher lost the queue acknowledgement.
        WHERE p.petition_id = o.petition_id AND c.enqueued_at IS NULL
          AND (c.id IS NULL OR c.state = 'ready')
      )
      ORDER BY o.requested_at, o.petition_id LIMIT 100
    )
  `)
}

export function openPaymentDispatcher() {
  const queue = createPaymentQueue(PAYMENT_QUEUE)
  const enqueueBatch = createChargeBatch(queue, 'collectPledge', {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1000 },
    ordering: { key: 'payment-provider', concurrency: 4, rateLimit: { max: 10, duration: 1000 } },
    removeOnComplete: true,
    removeOnFail: true,
  })
  async function dispatchCollections() {
    await prepareCharges()
    const { rows } = await write<{ id: string; trace_parent: string | null }>(sql`/* readyCharges */
    WITH ready AS NOT MATERIALIZED (
      SELECT c.id, c.enqueued_at, r.trace_parent FROM payment_charges AS c
      LEFT JOIN collection_traces r USING (petition_id)
      JOIN view_collectible_charges eligible ON eligible.charge_id = c.id
      JOIN card_pledges AS p USING (owner_user_id, petition_id, charity_id)
      JOIN payment_methods AS m USING (owner_user_id, card_id)
      WHERE c.state = 'ready' AND m.provider = ${paymentProvider()}
    ), candidates AS (
      (SELECT id, enqueued_at, trace_parent FROM ready WHERE enqueued_at IS NULL
        ORDER BY id LIMIT 100)
      UNION ALL
      (SELECT id, enqueued_at, trace_parent FROM ready WHERE enqueued_at < now() - interval '5 minutes'
        ORDER BY enqueued_at NULLS FIRST, id LIMIT 100)
    )
    -- Alternate the two bounded lists. Either can borrow the other's unused slots.
    SELECT id, trace_parent FROM candidates
    ORDER BY row_number() OVER (PARTITION BY enqueued_at IS NULL ORDER BY enqueued_at, id), id LIMIT 100
  `)
    if (rows.length) {
      const ids = rows.map(row => row.id)
      await enqueueBatch(rows)
      await write(sql`/* rememberEnqueue */
      UPDATE payment_charges SET enqueued_at = now() WHERE id = ANY(${ids}::uuid[])
    `)
    }
    await markDispatched()
    return rows.length
  }
  return { queue, dispatchCollections }
}
