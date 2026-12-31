import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { recordScan, type Sweep } from './sweep-health.mts'

type Position = { after: string | null; through: string | null; revision: string }
type Page = (cursor: string | null, through: string) => Promise<string | null>

// Gateway calls must not hold a transaction or lock. A competing worker can repeat
// an idempotent page, but cannot advance a new pass using an old page's result.
export async function runSweepPage(name: Sweep, run: Page) {
  const { rows } = await write<Position>(sql`/* paymentSweepPosition */
    SELECT cursor_record_key AS after, updated_at::text AS revision,
      COALESCE(sweep_upper_bound_record_key, CASE WHEN sweep_name = 'statements'
        THEN (SELECT id FROM posts ORDER BY id DESC LIMIT 1)
        ELSE (SELECT id FROM payment_charges ORDER BY id DESC LIMIT 1)
      END) AS through
    FROM payment_sweep_cursors WHERE sweep_name = ${name}
  `)
  const position = rows[0]
  if (!position) throw new Error('Missing payment sweep checkpoint')
  const { after, through, revision } = position
  const next = through ? await run(after, through) : null
  const cursor = next === through ? null : next
  if (cursor === null && after === null) {
    await recordScan(name)
    return
  }
  if (cursor && after && cursor <= after) throw new Error('Payment sweep failed to advance')
  const result = await write(sql`/* advancePaymentSweep */
    UPDATE payment_sweep_cursors
    SET cursor_record_key = ${cursor}, sweep_upper_bound_record_key = ${cursor ? through : null}
    WHERE sweep_name = ${name} AND updated_at = ${revision}::timestamptz
  `)
  if (result.rowCount) await recordScan(name)
}
