import sql from 'sql-template-strings'
import { type TransactionQuery, beginTransaction, write } from '../../data-stores/psql/index.mts'
import { paymentProvider } from './gateway.mts'
import { refundEvidence, type RefundCredit, type RefundSale } from './refund-evidence.mts'

// Group provider credits by the local charge whose balance must be locked.
type Evidence = { id: string; credits: RefundCredit[] }

async function lockSale(tx: TransactionQuery, row: RefundSale) {
  // lock-reason: prevents: stale evidence or duplicate credits; writer: refund reconciliation, dispute release or adjustment import.
  const charge = await tx(sql`/* lockRefundSale */
    SELECT id FROM payment_charges WHERE id = ${row.id} AND state = 'settled'
      AND provider_reference = ${row.provider_reference} FOR NO KEY UPDATE
  `)
  return charge.rowCount === 1
}

// Commit the hold before fetching credits. Neither a failed lookup nor a rejected import
// should release funds once the verified sale signals a dispute.
export async function holdForDispute(row: RefundSale) {
  await using tx = await beginTransaction()
  if (!(await lockSale(tx, row))) throw new Error('Disputed sale changed')
  await tx(sql`/* holdDisputedCharge */
    INSERT INTO payment_dispute_reviews (charge_id) VALUES (${row.id})
    ON CONFLICT (charge_id) DO NOTHING
  `)
  await tx(sql`/* invalidateDisputeClearance */
    INSERT INTO dispute_observations (charge_id) VALUES (${row.id})
    ON CONFLICT (charge_id) DO UPDATE SET cleared_at = NULL, observed_at = clock_timestamp()
  `)
  await tx.commit()
}

export async function verifyImportedRefunds(adminId: string, ids: string[], dryRun = false) {
  if (ids.length === 0) return []
  const { rows } = await write<RefundSale & { provider: string }>(sql`/* importedRefundSales */
    SELECT m.provider, c.id, c.provider_reference, p.usd_minor_units::text
    FROM payment_charges c JOIN card_pledges p USING (owner_user_id, petition_id, charity_id)
    JOIN payment_methods m USING (owner_user_id, card_id)
    WHERE c.id = ANY(${ids}::uuid[]) AND c.state = 'settled'
      AND EXISTS (SELECT 1 FROM users u WHERE u.id = ${adminId} AND u.role = 'admin'
        AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id))
    LIMIT 10000
  `)
  if (rows.length !== new Set(ids).size) throw new Error('Unverified payment for refund')
  const sales = rows.filter(row => row.provider === 'braintree_sandbox')
  if (sales.length > 2) throw new Error('Import refunds for at most two sandbox charges at a time')
  return Promise.all(
    sales.map(async row => {
      const credits = await refundEvidence(row, dryRun ? undefined : holdForDispute)
      if (!Array.isArray(credits)) throw new Error('Unverified sandbox refund')
      return { id: row.id, credits }
    }),
  )
}

export async function agreesWithLedger(
  tx: TransactionQuery,
  evidence: Evidence[],
  mode: 'proposal' | 'import' | 'complete',
) {
  if (!evidence.length) return true
  const ids = evidence.map(row => row.id)
  const credits = evidence.flatMap(row =>
    row.credits.map(credit => ({ ...credit, charge_id: row.id })),
  )
  const conflict = await tx(sql`/* checkRefundHistory */
    WITH expected AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(credits)}::jsonb)
        AS rows(charge_id uuid, event_reference text, usd_minor_units bigint)
    )
    SELECT charge_id FROM payment_refund_reviews WHERE charge_id = ANY(${ids}::uuid[]) AND ${mode !== 'proposal'}
    UNION ALL
    SELECT x.charge_id FROM expected x
    JOIN grant_transfers tr ON tr.reference = substring(x.event_reference FROM 12)
    UNION ALL
    SELECT x.charge_id FROM expected x JOIN payment_entries e USING (event_reference)
    WHERE e.charge_id <> x.charge_id OR e.kind <> 'refund' OR e.usd_minor_units <> x.usd_minor_units
    UNION ALL
    SELECT e.charge_id FROM payment_entries e
    WHERE e.kind = 'refund' AND e.charge_id = ANY(${ids}::uuid[])
      AND NOT EXISTS (SELECT 1 FROM expected x WHERE x.charge_id = e.charge_id
        AND x.event_reference = e.event_reference AND x.usd_minor_units = e.usd_minor_units)
    UNION ALL
    SELECT x.charge_id FROM expected x WHERE ${mode === 'complete'} AND NOT EXISTS (
      SELECT 1 FROM payment_entries e WHERE e.event_reference = x.event_reference
        AND e.kind = 'refund' AND e.charge_id = x.charge_id AND e.usd_minor_units = x.usd_minor_units
    )
    LIMIT 1
  `)
  return !conflict.rowCount
}

export async function recordCredits(
  tx: TransactionQuery,
  row: RefundSale,
  credits: RefundCredit[],
) {
  if (credits.length) {
    // A different charge can reserve this reference. Check again in a fresh statement after waiting.
    // lock-reason: prevents: a manual transfer taking the same credit reference; writer: startGrantTransfer.
    await tx(sql`/* protectRefundReferences */ LOCK TABLE grant_transfers IN SHARE MODE`)
    await tx(sql`/* addVerifiedRefunds */
      INSERT INTO payment_entries (charge_id, kind, usd_minor_units, event_reference)
      SELECT ${row.id}, 'refund', usd_minor_units, event_reference
      FROM jsonb_to_recordset(${JSON.stringify(credits)}::jsonb) AS rows(usd_minor_units bigint, event_reference text)
      ORDER BY event_reference ON CONFLICT (event_reference) DO NOTHING
    `)
  }
  return agreesWithLedger(tx, [{ id: row.id, credits }], 'complete')
}

async function applyCredits(row: RefundSale, credits: RefundCredit[], started: string | null) {
  await using tx = await beginTransaction()
  if (!(await lockSale(tx, row))) return false
  if (!(await recordCredits(tx, row, credits))) return false
  if (started) {
    await tx(sql`/* confirmDisputeAbsence */
      INSERT INTO dispute_observations (charge_id, observed_at, cleared_at)
      SELECT charge_id, created_at, clock_timestamp() FROM payment_dispute_reviews
      WHERE charge_id = ${row.id} AND created_at < ${started}::timestamptz
      ORDER BY charge_id
      ON CONFLICT (charge_id) DO UPDATE SET cleared_at = EXCLUDED.cleared_at
      WHERE dispute_observations.cleared_at IS NULL AND dispute_observations.observed_at < ${started}::timestamptz
    `)
  }
  await tx.commit()
  return true
}

async function reconcileRefund(row: RefundSale & { started: string }) {
  let empty = false
  const evidence = await refundEvidence(row, holdForDispute, () => {
    empty = true
  })
  if (Array.isArray(evidence) && (await applyCredits(row, evidence, empty ? row.started : null)))
    return
  const reason = Array.isArray(evidence) ? 'ledger' : evidence
  await write(sql`/* quarantineRefund */
    INSERT INTO payment_refund_reviews (charge_id, reason) VALUES (${row.id}, ${reason})
    ON CONFLICT (charge_id) DO NOTHING
  `)
  console.error('Sandbox refund requires review')
}

export async function reconcileRefunds(cursor: string | null, through?: string) {
  if (paymentProvider() !== 'braintree_sandbox') return null
  const { rows } = await write<RefundSale & { started: string }>(sql`/* sandboxRefundSales */
    SELECT statement_timestamp()::text AS started, c.id, c.provider_reference, p.usd_minor_units::text
    FROM payment_charges c JOIN card_pledges p USING (owner_user_id, petition_id, charity_id)
    JOIN payment_methods m USING (owner_user_id, card_id)
    WHERE c.state = 'settled' AND m.provider = 'braintree_sandbox'
      AND (${through ?? null}::uuid IS NULL OR c.id <= ${through ?? null})
      AND c.id > COALESCE(${cursor}::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
      AND NOT EXISTS (SELECT 1 FROM payment_refund_reviews r WHERE r.charge_id = c.id)
    ORDER BY c.id LIMIT 2
  `)
  const results = await Promise.allSettled(rows.map(reconcileRefund))
  if (results.some(result => result.status === 'rejected'))
    console.error('Sandbox refund lookup failed')
  return rows.length === 2 ? rows[1].id : null
}
