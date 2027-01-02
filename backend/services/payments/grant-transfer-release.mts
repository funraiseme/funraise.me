import { lockSettledCharges } from './grants.mts'
import { PDFDocument } from 'pdf-lib'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'

const maximumBytes = 1024 * 1024

async function bankDocument(value: unknown) {
  if (typeof value !== 'string' || value.length > 4 * Math.ceil(maximumBytes / 3)) return null
  const bytes = Buffer.from(value, 'base64')
  if (
    bytes.length > maximumBytes ||
    bytes.toString('base64') !== value ||
    bytes.subarray(0, 5).toString() !== '%PDF-' ||
    !bytes.subarray(-32).toString().trimEnd().endsWith('%%EOF')
  )
    return null
  try {
    const pdf = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false })
    return pdf.getPageCount() > 0 ? bytes : null
  } catch {
    return null
  }
}

type Confirmation = { reference: string; reason: string; evidence: Buffer }

async function confirmation(input: Record<string, unknown>): Promise<Confirmation | null> {
  const { reference, reason, outcome } = input
  if (
    outcome !== 'confirmed_unpaid' ||
    typeof reference !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(reference) ||
    typeof reason !== 'string' ||
    !reason.trim() ||
    reason.trim().length > 500 ||
    reason.includes('\0')
  )
    return null
  const evidence = await bankDocument(input.evidence)
  return evidence && { reference, reason: reason.trim(), evidence }
}

export async function releaseGrantTransfer(
  adminId: string,
  chargeId: string,
  grantId: string,
  input: Record<string, unknown>,
) {
  const proof = await confirmation(input)
  if (!proof) return 'invalid'
  await using tx = await beginTransaction()
  // The payout importer takes the same charge and administrator locks. Recheck the
  // reservation after waiting. A confirmed failure can close only this exact grant.
  if (!(await lockSettledCharges(tx, [chargeId], adminId))) return 'unavailable'
  const result = await tx(sql`/* releaseGrantTransfer */
    WITH released AS (
      UPDATE grant_requests g SET cancelled_at = statement_timestamp(), cancelled_by_user_id = ${adminId}
      FROM grant_transfers t
      WHERE g.id = ${grantId} AND g.charge_id = ${chargeId}
        AND t.grant_request_id = g.id AND t.reference = ${proof.reference}
        AND g.approved_at IS NOT NULL AND g.entry_id IS NULL AND g.cancelled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM payment_entries WHERE event_reference = ${`adjustment:${proof.reference}`})
      RETURNING g.id
    ), decision AS (
      INSERT INTO admin_decision_events (decision, operator_key, record_key)
      SELECT 'release_grant_transfer', ${adminId}::uuid, id FROM released
      RETURNING id
    )
    INSERT INTO grant_transfer_releases (event_id, reference, reason, evidence)
    SELECT id, ${proof.reference}, ${proof.reason}, ${proof.evidence} FROM decision
  `)
  if (result.rowCount !== 1) return 'unavailable'
  await tx.commit()
  return 'released'
}

type Release = {
  reference: string
  reason: string
  operatorId: string
  releasedAt: Date
  evidence: Buffer
}

export async function grantTransferRelease(grantId: string) {
  const { rows } = await write<Release>(sql`/* grantTransferRelease */
    SELECT r.reference, r.reason, e.operator_key AS "operatorId", e.occurred_at AS "releasedAt", r.evidence
    FROM admin_decision_events e JOIN grant_transfer_releases r ON r.event_id = e.id
    WHERE e.record_key = ${grantId} AND e.decision = 'release_grant_transfer'
    LIMIT 1
  `)
  const row = rows[0]
  return row && { ...row, evidence: row.evidence.toString('base64') }
}
