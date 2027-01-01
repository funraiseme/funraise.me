import { expectedTransactions } from './search-results.mts'
import { addAbortSignal } from 'node:stream'
import type braintree from 'braintree'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { paymentProvider, saleStatus, sandbox } from './gateway.mts'

type Claim = { id: string; provider_reference: string | null; usd_minor_units: string }

async function findSingleSale(row: Claim) {
  const stream = sandbox().transaction.search(search => search.orderId().is(row.id))
  let reference: string | undefined
  for await (const item of addAbortSignal(AbortSignal.timeout(10000), stream)) {
    const sale: braintree.Transaction = item
    // The SDK may emit an empty item after a failed page request.
    if (typeof sale?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/u.test(sale.id))
      throw new Error('Invalid transaction search result')
    if (reference) return null
    if (row.provider_reference !== null && row.provider_reference !== sale.id) return null
    if (saleStatus(sale, row.id, sale.id, row.usd_minor_units) === 'uncertain') return null
    reference = sale.id
  }
  const expected = expectedTransactions(stream)
  if (!expected) throw new Error('Saturated order search')
  if (reference === undefined ? expected.size > 0 : expected.size !== 1 || !expected.has(reference))
    throw new Error('Incomplete order search')
  return reference
}

async function recoverClaim(row: Claim) {
  const reference = await findSingleSale(row)
  if (!reference) return
  // Only restore tracking. The settlement sweep independently looks up the sale by ID.
  await write(sql`/* recoverPaymentReference */
    UPDATE payment_charges SET state = 'submitted', provider_reference = ${reference}
    WHERE id = ${row.id} AND state = 'uncertain'
      AND provider_reference IS NOT DISTINCT FROM ${row.provider_reference}::text
  `)
}

async function reportBacklog() {
  const result = await write(sql`/* paymentReviewBacklog */
    SELECT r.charge_id FROM view_payment_reviews r
    JOIN payment_charges c ON c.id = r.charge_id
    JOIN card_pledges p USING (owner_user_id, petition_id, charity_id)
    JOIN payment_methods m USING (owner_user_id, card_id)
    WHERE m.provider = 'braintree_sandbox' LIMIT 1
  `)
  if (result.rowCount) console.error('Payment review backlog')
}

export async function recoverPayments(cursor: string | null, through?: string) {
  if (paymentProvider() !== 'braintree_sandbox') return null
  const { rows } = await write<Claim>(sql`/* uncertainPaymentClaims */
    SELECT c.id, c.provider_reference, p.usd_minor_units::text
    FROM payment_charges c JOIN card_pledges p USING (owner_user_id, petition_id, charity_id)
    JOIN payment_methods m USING (owner_user_id, card_id)
    WHERE c.state = 'uncertain' AND m.provider = 'braintree_sandbox'
      AND c.claimed_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes'
      AND (${through ?? null}::uuid IS NULL OR c.id <= ${through ?? null})
      AND c.id > COALESCE(${cursor}::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
    ORDER BY c.id LIMIT 4
  `)
  const results = await Promise.allSettled(rows.map(recoverClaim))
  await reportBacklog()
  if (results.some(result => result.status === 'rejected'))
    console.error('Payment recovery sweep failed')
  else console.info('Payment recovery sweep complete')
  return rows.length === 4 ? rows[3].id : null
}
