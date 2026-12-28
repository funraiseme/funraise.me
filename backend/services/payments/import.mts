import { linkGrants, lockSettledCharges } from './grants.mts'
import { agreesWithLedger, verifyImportedRefunds } from './refunds.mts'
import { createHash } from 'node:crypto'
import sql from 'sql-template-strings'
import { type TransactionQuery, beginTransaction } from '../../data-stores/psql/index.mts'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu
const kinds = new Set(['fee', 'refund', 'dispute', 'payout'])
const allowed = new Set(['chargeId', 'kind', 'usdCents', 'eventReference', 'grantId'])

function adjustment(row: unknown) {
  if (
    !row ||
    typeof row !== 'object' ||
    Object.keys(row).some(key => !allowed.has(key)) ||
    !('chargeId' in row) ||
    !('kind' in row) ||
    !('usdCents' in row) ||
    !('eventReference' in row)
  ) {
    throw new Error('Unexpected adjustment fields')
  }
  const { chargeId, kind, usdCents, eventReference } = row
  if (
    typeof chargeId !== 'string' ||
    !uuid.test(chargeId) ||
    typeof kind !== 'string' ||
    !kinds.has(kind) ||
    typeof usdCents !== 'number' ||
    !Number.isSafeInteger(usdCents) ||
    usdCents <= 0 ||
    typeof eventReference !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(eventReference)
  ) {
    throw new Error('Invalid adjustment')
  }
  const grant = 'grantId' in row ? row.grantId : undefined
  if (grant !== undefined && (kind !== 'payout' || typeof grant !== 'string' || !uuid.test(grant)))
    throw new Error('Invalid grant identifier')
  return {
    grant_id: grant,
    charge_id: chargeId.toLowerCase(),
    kind,
    usd_minor_units: usdCents,
    event_reference: `adjustment:${eventReference}`,
  }
}

async function writeEntries(tx: TransactionQuery, json: string, adminId: string, digest: string) {
  return tx<{ id: string; charge_id: string; kind: string }>(sql`/* recordDeductions */
    WITH inserted AS (
      INSERT INTO payment_entries (charge_id, kind, usd_minor_units, event_reference)
      SELECT charge_id, kind, usd_minor_units, event_reference FROM jsonb_to_recordset(${json}::jsonb)
        AS rows(charge_id uuid, kind ledger_kinds, usd_minor_units bigint, event_reference text)
      ORDER BY event_reference
      ON CONFLICT (event_reference) DO NOTHING
      RETURNING id, charge_id, kind
    ), audited AS (
      INSERT INTO payment_imports (entry_id, administrator_user_id, source_sha256)
      SELECT id, ${adminId}, ${digest} FROM inserted
    )
    SELECT id, charge_id, kind FROM inserted
  `)
}

async function verifyEntries(tx: TransactionQuery, json: string, count: number, payouts: string[]) {
  const matches = await tx(sql`/* verifyDeductions */
    SELECT e.id FROM jsonb_to_recordset(${json}::jsonb)
      AS rows(charge_id uuid, kind ledger_kinds, usd_minor_units bigint, event_reference text, grant_id uuid)
    JOIN payment_entries AS e USING (event_reference, charge_id, kind, usd_minor_units)
    LEFT JOIN grant_requests g ON g.entry_id = e.id
    WHERE g.id IS NOT DISTINCT FROM rows.grant_id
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

export async function recordDeduction(adminId: string, bytes: Uint8Array) {
  if (!uuid.test(adminId) || bytes.length > 1_048_576) throw new Error('Invalid import')
  const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (!Array.isArray(parsed) || !parsed.length || parsed.length > 250)
    throw new Error('Invalid batch size')
  const entries = parsed.map(adjustment)
  if (new Set(entries.map(entry => entry.event_reference)).size !== entries.length) {
    throw new Error('Duplicate reference within batch')
  }
  const digest = createHash('sha256').update(bytes).digest('hex')
  const json = JSON.stringify(entries)
  const chargeIds = [...new Set(entries.map(entry => entry.charge_id))]
  const refundIds = entries.flatMap(entry => (entry.kind === 'refund' ? [entry.charge_id] : []))
  const evidence = await verifyImportedRefunds(adminId, refundIds)
  await using tx = await beginTransaction()
  if (!(await lockSettledCharges(tx, chargeIds, adminId)))
    throw new Error('Unauthorized operator or unsettled charge')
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
  await tx.commit()
  return { digest, inserted: rows.length, duplicates: entries.length - rows.length }
}
