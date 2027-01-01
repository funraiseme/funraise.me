import { recordAuthorization } from '../admin/audit.mts'
import sql from 'sql-template-strings'
import { beginTransaction, type TransactionQuery } from '../../data-stores/psql/index.mts'

export async function lockSettledCharges(
  tx: TransactionQuery,
  chargeIds: string[],
  adminId: string,
) {
  // lock-reason: prevents: concurrent spending and refund quarantine insertion; writer: grant decisions, refund worker or adjustment import.
  const locked = await tx(sql`/* lockSettledCharges */
    SELECT id FROM payment_charges WHERE state = 'settled' AND id = ANY(${chargeIds}::uuid[])
      AND EXISTS (SELECT 1 FROM users AS u WHERE id = ${adminId} AND role = 'admin'
        AND NOT EXISTS (SELECT 1 FROM user_suspensions AS s WHERE s.user_id = u.id))
    ORDER BY id FOR UPDATE
  `)
  if (locked.rowCount !== chargeIds.length) return false
  // Once the charges are locked, proposals cannot change until commit. Lock
  // all involved accounts in UUID order, including those on unpaid grants.
  // lock-reason: prevents: role revocation between authorization and settlement; writer: bootstrapAdmin.
  const actors = await tx<{ id: string }>(sql`/* lockPaymentAdministrators */
    WITH participants AS (
      SELECT ${adminId}::uuid AS user_id
      UNION ALL SELECT requested_by_user_id FROM grant_requests
        WHERE charge_id = ANY(${chargeIds}::uuid[]) AND cancelled_at IS NULL AND entry_id IS NULL
      UNION ALL SELECT approved_by_user_id FROM grant_requests
        WHERE charge_id = ANY(${chargeIds}::uuid[]) AND cancelled_at IS NULL AND entry_id IS NULL
      UNION ALL SELECT requested_by_user_id FROM dispute_releases
        WHERE charge_id = ANY(${chargeIds}::uuid[]) AND cancelled_at IS NULL AND approved_at IS NULL
      UNION ALL SELECT requested_by_user_id FROM refund_releases
        WHERE charge_id = ANY(${chargeIds}::uuid[]) AND cancelled_at IS NULL AND approved_at IS NULL
    )
    SELECT u.id FROM users u WHERE u.id IN (SELECT user_id FROM participants)
      AND u.role = 'admin' AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id)
    ORDER BY u.id FOR SHARE
  `)
  return actors.rows.some(row => row.id === adminId.toLowerCase())
}

async function eligible(tx: TransactionQuery, ids: string[]) {
  // lock-reason: prevents: revocation while a grant is authorized or recorded; writer: charity verification withdrawal.
  const verified = await tx(sql`/* lockGrantRecipients */
    SELECT c.id FROM payment_charges c JOIN verified_charities v ON v.charity_id = c.charity_id
    WHERE c.id = ANY(${ids}::uuid[])
      AND NOT EXISTS (SELECT 1 FROM payment_dispute_reviews d WHERE d.charge_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM payment_refund_reviews r WHERE r.charge_id = c.id)
    ORDER BY v.charity_id FOR SHARE OF v
  `)
  return verified.rowCount === ids.length
}

export async function requestGrant(
  adminId: string,
  chargeId: string,
  usdCents: number,
  verificationReference: string,
) {
  if (
    !Number.isSafeInteger(usdCents) ||
    usdCents <= 0 ||
    !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(verificationReference)
  )
    return null
  await using tx = await beginTransaction()
  if (!(await lockSettledCharges(tx, [chargeId], adminId)) || !(await eligible(tx, [chargeId])))
    return null
  const { rows } = await tx<{ id: string }>(sql`/* proposeGrant */
    INSERT INTO grant_requests (charge_id, usd_minor_units, verification_reference, charity_verified_at, requested_by_user_id)
    SELECT c.id, ${usdCents}, ${verificationReference}, v.verified_at, ${adminId}
    FROM payment_charges c JOIN verified_charities v ON v.charity_id = c.charity_id
    JOIN view_grant_balances b ON b.charge_id = c.id
    WHERE c.id = ${chargeId} AND b.available_minor_units >= ${usdCents}
    ORDER BY c.id
    ON CONFLICT (charge_id) WHERE cancelled_at IS NULL AND entry_id IS NULL DO NOTHING
    RETURNING id
  `)
  const proposal = rows[0]
  if (!proposal) return null
  await recordAuthorization(tx, adminId, 'request_grant', proposal.id)
  await tx.commit()
  return proposal.id
}

export async function decideGrant(
  adminId: string,
  chargeId: string,
  grantId: string,
  action: 'approve' | 'cancel',
) {
  await using tx = await beginTransaction()
  if (!(await lockSettledCharges(tx, [chargeId], adminId))) return false
  if (action === 'approve' && !(await eligible(tx, [chargeId]))) return false
  const result =
    action === 'cancel'
      ? await tx(sql`/* cancelGrant */
    UPDATE grant_requests SET cancelled_at = now(), cancelled_by_user_id = ${adminId}
    WHERE id = ${grantId} AND charge_id = ${chargeId} AND entry_id IS NULL AND cancelled_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM grant_transfers WHERE grant_request_id = ${grantId})
  `)
      : await tx(sql`/* approveGrant */
    UPDATE grant_requests g SET approved_at = now(), approved_by_user_id = ${adminId}
    FROM payment_charges c JOIN verified_charities v ON v.charity_id = c.charity_id
    JOIN view_grant_balances b ON b.charge_id = c.id
    WHERE g.id = ${grantId} AND g.charge_id = ${chargeId} AND c.id = g.charge_id
      AND g.approved_at IS NULL AND g.cancelled_at IS NULL AND g.entry_id IS NULL
      AND v.verified_at = g.charity_verified_at
      AND g.requested_by_user_id <> ${adminId}
        AND EXISTS (SELECT 1 FROM view_current_authorizations a WHERE a.record_key = g.id
          AND a.decision = 'request_grant' AND a.operator_key = g.requested_by_user_id)
      AND b.available_minor_units >= g.usd_minor_units
  `)
  if (result.rowCount !== 1) return false
  await recordAuthorization(tx, adminId, `${action}_grant`, grantId)
  await tx.commit()
  return true
}

export async function startGrantTransfer(
  adminId: string,
  chargeId: string,
  grantId: string,
  reference: string,
) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(reference)) return false
  await using tx = await beginTransaction()
  if (!(await lockSettledCharges(tx, [chargeId], adminId)) || !(await eligible(tx, [chargeId])))
    return false
  const started = await tx(sql`/* reserveGrantTransfer */
    INSERT INTO grant_transfers (grant_request_id, reference)
    SELECT g.id, ${reference} FROM view_pending_grants g
    JOIN payment_charges c ON c.id = g.charge_id
    JOIN verified_charities v ON v.charity_id = c.charity_id
    JOIN view_grant_balances b ON b.charge_id = c.id
    WHERE g.id = ${grantId} AND g.charge_id = ${chargeId}
      AND g.approved_at IS NOT NULL AND NOT g.stale AND v.verified_at = g.charity_verified_at
      AND b.available_minor_units >= g.usd_minor_units
      AND NOT EXISTS (SELECT 1 FROM grant_transfers WHERE grant_request_id = g.id)
    ON CONFLICT (reference) DO NOTHING
  `)
  if (!started.rowCount) return false
  // Read after taking the insert lock, so an import that finished while we waited is visible.
  const audited = await tx(sql`/* auditGrantTransfer */
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'start_grant_transfer', ${adminId}::uuid, ${grantId}::uuid
    WHERE NOT EXISTS (SELECT 1 FROM payment_entries WHERE event_reference = ${`adjustment:${reference}`})
  `)
  if (!audited.rowCount) return false
  await tx.commit()
  return true
}

export async function linkGrants(
  tx: TransactionQuery,
  json: string,
  ids: string[],
  entries: string[],
) {
  if (!(await eligible(tx, ids))) throw new Error('Grant recipient unavailable')
  const result = await tx(sql`/* linkVerifiedGrantPayments */
    UPDATE grant_requests g SET entry_id = e.id
    FROM jsonb_to_recordset(${json}::jsonb) AS allocation(grant_id uuid, event_reference text)
    JOIN payment_entries e USING (event_reference)
    JOIN grant_transfers tr ON tr.grant_request_id = allocation.grant_id AND e.event_reference = 'adjustment:' || tr.reference
    JOIN payment_charges c ON c.id = e.charge_id
    JOIN verified_charities v ON v.charity_id = c.charity_id
    WHERE g.id = allocation.grant_id AND g.charge_id = ANY(${ids}::uuid[])
      AND e.id = ANY(${entries}::uuid[]) AND e.kind = 'payout' AND g.charge_id = e.charge_id AND g.usd_minor_units = e.usd_minor_units
      AND g.charity_verified_at = v.verified_at AND g.approved_at IS NOT NULL
      AND g.cancelled_at IS NULL AND g.entry_id IS NULL
      AND EXISTS (SELECT 1 FROM view_pending_grants p WHERE p.id = g.id AND NOT p.stale)
  `)
  if (result.rowCount !== ids.length) throw new Error('Unapproved grant allocation')
}
