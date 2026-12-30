import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { recordDecline, recordSettlement } from './charges.mts'
import { paymentProvider, settlementStatus } from './gateway.mts'

type Submitted = { id: string; provider_reference: string; usd_minor_units: string }

async function reconcile(row: Submitted) {
  const state = await settlementStatus(row.id, row.provider_reference, row.usd_minor_units)
  if (state === 'submitted') return
  if (state === 'settled') {
    await recordSettlement(row.id, row.provider_reference, row.usd_minor_units)
    return
  }
  if (state === 'declined') {
    await recordDecline(row.id, row.provider_reference)
    return
  }
  await write(sql`/* quarantineCharge */
    UPDATE payment_charges SET state = 'uncertain'
    WHERE id = ${row.id} AND provider_reference = ${row.provider_reference} AND state = 'submitted'
  `)
}

export async function reconcileSubmitted(afterId: string | null, through?: string) {
  if (paymentProvider() !== 'braintree_sandbox') return null
  const { rows } = await write<Submitted>(sql`/* submittedCharges */
    SELECT c.id, c.provider_reference, p.usd_minor_units::text
    FROM payment_charges AS c
    JOIN card_pledges AS p USING (owner_user_id, petition_id, charity_id)
    JOIN payment_methods AS m USING (owner_user_id, card_id)
    WHERE c.state = 'submitted' AND m.provider = 'braintree_sandbox'
      AND (${through ?? null}::uuid IS NULL OR c.id <= ${through ?? null})
      AND c.id > COALESCE(${afterId}::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
    ORDER BY c.id LIMIT 4
  `)
  // Revisit transient lookup failures next pass without starving other submitted orders.
  const outcomes = await Promise.allSettled(rows.map(reconcile))
  if (outcomes.some(outcome => outcome.status === 'rejected')) {
    console.error('Payment settlement lookup failed')
  }
  return rows.length === 4 ? rows[3].id : null
}
