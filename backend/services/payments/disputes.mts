import { recordAuthorization } from '../admin/audit.mts'
import sql from 'sql-template-strings'
import { beginTransaction } from '../../data-stores/psql/index.mts'
import { lockSettledCharges } from './grants.mts'

export async function requestRelease(
  adminId: string,
  chargeId: string,
  reviewId: string,
  verificationReference: string,
) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(verificationReference)) return null
  await using tx = await beginTransaction()
  if (!(await lockSettledCharges(tx, [chargeId], adminId))) return null
  const { rows } = await tx<{ id: string }>(sql`/* requestDisputeRelease */
    INSERT INTO dispute_releases (charge_id, held_at, cleared_at, verification_reference, requested_by_user_id)
    SELECT charge_id, created_at, cleared_at, ${verificationReference}, ${adminId}
    FROM payment_dispute_reviews JOIN dispute_observations USING (charge_id)
    WHERE id = ${reviewId} AND charge_id = ${chargeId} AND cleared_at IS NOT NULL
    ORDER BY charge_id
    ON CONFLICT (charge_id) WHERE cancelled_at IS NULL AND approved_at IS NULL DO NOTHING
    RETURNING id
  `)
  const proposal = rows[0]
  if (!proposal) return null
  await recordAuthorization(tx, adminId, 'request_dispute_release', proposal.id)
  await tx.commit()
  return proposal.id
}

export async function decideRelease(
  adminId: string,
  chargeId: string,
  reviewId: string,
  requestId: string,
  action: 'approve' | 'cancel',
) {
  await using tx = await beginTransaction()
  if (!(await lockSettledCharges(tx, [chargeId], adminId))) return false
  const result =
    action === 'cancel'
      ? await tx(sql`/* cancelDisputeRelease */
    UPDATE dispute_releases r SET cancelled_at = now(), cancelled_by_user_id = ${adminId}
    FROM dispute_observations d
    WHERE r.id = ${requestId} AND r.charge_id = ${chargeId} AND d.charge_id = r.charge_id
      AND d.id = ${reviewId} AND r.approved_at IS NULL AND r.cancelled_at IS NULL
  `)
      : await tx(sql`/* approveDisputeRelease */
    WITH released AS (
      DELETE FROM payment_dispute_reviews d USING dispute_releases r, dispute_observations o
      WHERE o.charge_id = d.charge_id AND o.id = ${reviewId} AND d.charge_id = ${chargeId} AND r.charge_id = d.charge_id
        AND r.id = ${requestId} AND r.held_at = d.created_at AND r.cleared_at = o.cleared_at
        AND r.approved_at IS NULL AND r.cancelled_at IS NULL
        AND r.requested_by_user_id <> ${adminId}
        AND EXISTS (SELECT 1 FROM view_current_authorizations a WHERE a.record_key = r.id
          AND a.decision = 'request_dispute_release' AND a.operator_key = r.requested_by_user_id)
      RETURNING r.id
    )
    UPDATE dispute_releases SET approved_at = now(), approved_by_user_id = ${adminId}
    WHERE id IN (SELECT id FROM released)
  `)
  if (result.rowCount !== 1) return false
  await recordAuthorization(tx, adminId, `${action}_dispute_release`, requestId)
  await tx.commit()
  return true
}
