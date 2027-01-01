import { parseBatch, uuid } from './adjustments.mts'
import { linkGrants, lockSettledCharges } from './grants.mts'
import { agreesWithLedger, verifyImportedRefunds } from './refunds.mts'
import { createHash } from 'node:crypto'
import sql from 'sql-template-strings'
import { type TransactionQuery, beginTransaction } from '../../data-stores/psql/index.mts'

async function writeEntries(tx: TransactionQuery, json: string, adminId: string, digest: string) {
  return tx<{ id: string; charge_id: string; kind: string }>(
    `/* recordDeductions */
    WITH inserted AS (
      INSERT INTO payment_entries (charge_id, kind, usd_minor_units, event_reference)
      SELECT charge_id, kind, usd_minor_units, event_reference FROM jsonb_to_recordset($1::jsonb)
        AS rows(charge_id uuid, kind ledger_kinds, usd_minor_units bigint, event_reference text)
      ORDER BY event_reference
      ON CONFLICT (event_reference) DO NOTHING
      RETURNING id, charge_id, kind
    ), audited AS (
      INSERT INTO payment_imports (entry_id, administrator_user_id, source_sha256)
      SELECT id, $2, $3 FROM inserted
    ), recorded AS (
      INSERT INTO admin_decision_events (decision, operator_key, record_key)
      SELECT 'import_adjustment', $2::uuid, id
      FROM inserted ORDER BY id
    )
    SELECT id, charge_id, kind FROM inserted
  `,
    [json, adminId, digest],
  )
}

async function verifyEntries(tx: TransactionQuery, json: string, count: number, payouts: string[]) {
  const matches = await tx(sql`/* verifyDeductions */
    SELECT e.id FROM jsonb_to_recordset(${json}::jsonb)
      AS rows(charge_id uuid, kind ledger_kinds, usd_minor_units bigint, event_reference text, grant_id uuid)
    JOIN payment_entries AS e USING (event_reference, charge_id, kind, usd_minor_units)
    LEFT JOIN grant_requests g ON g.entry_id = e.id
    WHERE g.id IS NOT DISTINCT FROM rows.grant_id
      AND (e.kind = 'payout' OR NOT EXISTS (
        SELECT 1 FROM grant_transfers tr WHERE tr.reference = substring(e.event_reference FROM 12)
      ))
  `)
  if (matches.rowCount !== count) throw new Error('Adjustment reference conflict')
  if (!payouts.length) return
  const negative = await tx(sql`/* verifyPayoutBalances */
    SELECT charge_id FROM payment_entries WHERE charge_id = ANY(${payouts}::uuid[])
    GROUP BY charge_id HAVING SUM(CASE WHEN kind = 'settlement' THEN usd_minor_units ELSE -usd_minor_units END) < 0
    LIMIT 1
  `)
  if (negative.rowCount) throw new Error('Insufficient funds for payout')
}

export const importByteLimit = 4 * 1024 * 1024

export async function recordDeduction(adminId: string, bytes: Uint8Array, dryRun = false) {
  if (!uuid.test(adminId) || bytes.length > importByteLimit) throw new Error('Invalid import')
  const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  const entries = parseBatch(parsed)
  const digest = createHash('sha256').update(bytes).digest('hex')
  const json = JSON.stringify(entries)
  const chargeIds = [...new Set(entries.map(entry => entry.charge_id))]
  const refundIds = entries.flatMap(entry => (entry.kind === 'refund' ? [entry.charge_id] : []))
  const evidence = await verifyImportedRefunds(adminId, refundIds, dryRun)
  await using tx = await beginTransaction()
  if (!(await lockSettledCharges(tx, chargeIds, adminId)))
    throw new Error('Unauthorized operator or unsettled charge')
  // lock-reason: prevents: a concurrent reservation reusing an adjustment reference on another charge; writer: startGrantTransfer.
  await tx(sql`/* protectGrantReferences */ LOCK TABLE grant_transfers IN SHARE MODE`)
  const { rows } = await writeEntries(tx, json, adminId, digest)
  const payouts = rows.filter(entry => entry.kind === 'payout')
  const ids = payouts.map(entry => entry.charge_id)
  if (ids.length)
    await linkGrants(
      tx,
      json,
      ids,
      payouts.map(entry => entry.id),
    )
  await verifyEntries(tx, json, entries.length, ids)
  if (!(await agreesWithLedger(tx, evidence, 'import')))
    throw new Error('Unverified refund reference or amount')
  if (dryRun) await tx.rollback()
  else await tx.commit()
  return { digest, inserted: rows.length, duplicates: entries.length - rows.length }
}
