import sql from 'sql-template-strings'
import { TimeUnit } from '@valkey/valkey-glide'
import { write } from '../../data-stores/psql/index.mts'
import { sessionValkeyClient } from '../../data-stores/valkey/clients.mts'
import { PAYMENT_QUEUE, paymentQueueOptions } from '../../queues/payments/config.mts'

export const sweepIntervals = {
  statements: 15 * 60_000,
  settlements: 15_000,
  refunds: 60_000,
  recovery: 60_000,
} as const

export type Sweep = keyof typeof sweepIntervals

function key(name: Sweep) {
  return `funraise:health:${paymentQueueOptions(PAYMENT_QUEUE).name}:sweep:${name}`
}

// A scan can complete without moving the cursor, including on an empty database.
// Keep activity separate from durable progress so reporting never rewrites a checkpoint.
export async function recordScan(name: Sweep) {
  try {
    await sessionValkeyClient.set(key(name), String(Date.now()), {
      expiry: { type: TimeUnit.Seconds, count: 86400 },
    })
  } catch {
    console.error('Payment scan activity report unavailable')
  }
}

type Checkpoint = { name: Sweep; checkpointSeconds: number | null }

export async function sweepHealth() {
  const { rows } = await write<Checkpoint>(sql`/* sweepHealth */
    SELECT sweep_name AS name,
      CASE WHEN cursor_record_key IS NOT NULL THEN
        floor(extract(epoch FROM statement_timestamp() - updated_at))::int
      END AS "checkpointSeconds"
    FROM payment_sweep_cursors ORDER BY sweep_name LIMIT 4
  `)
  if (rows.length !== 4) throw new Error('Missing payment sweep checkpoint')
  const scans = await sessionValkeyClient.mget(rows.map(row => key(row.name)))
  const now = Date.now()
  return rows.map(({ name, checkpointSeconds }, i) => {
    const time = Number(scans[i]?.toString())
    const age = Number.isSafeInteger(time) && time > 0 && time <= now ? now - time : null
    return {
      name,
      checkpointSeconds,
      scanSeconds: age === null ? null : Math.floor(age / 1000),
      stalled: age === null || age >= 3 * sweepIntervals[name],
    }
  })
}
