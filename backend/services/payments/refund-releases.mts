import { recordAuthorization } from '../admin/audit.mts'
import { createHash } from 'node:crypto'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { paymentProvider } from './gateway.mts'
import { lockSettledCharges } from './grants.mts'
import { refundEvidence, type RefundSale } from './refund-evidence.mts'
import { agreesWithLedger, holdForDispute, recordCredits } from './refunds.mts'

type Review = RefundSale & { held: string; provider: string }

// Fetch outside the transaction. Each decision rechecks the hold and the actor under the charge lock.
async function inspectRefund(adminId: string, chargeId: string, requestId: string | null) {
  const { rows } = await write<Review>(sql`/* inspectHeldRefund */
    SELECT c.id, c.provider_reference, m.provider, p.usd_minor_units::text, h.created_at::text AS held
    FROM payment_charges c JOIN card_pledges p USING (owner_user_id, petition_id, charity_id)
    JOIN payment_methods m USING (owner_user_id, card_id)
    JOIN payment_refund_reviews h ON h.charge_id = c.id
    LEFT JOIN refund_releases r ON r.charge_id = c.id AND r.approved_at IS NULL AND r.cancelled_at IS NULL
    WHERE c.id = ${chargeId} AND c.state = 'settled'
      AND r.id IS NOT DISTINCT FROM ${requestId}::uuid AND r.requested_by_user_id IS DISTINCT FROM ${adminId}::uuid
      AND EXISTS (SELECT 1 FROM users u WHERE u.id = ${adminId} AND u.role = 'admin'
        AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id))
    LIMIT 1
  `)
  const row = rows[0]
  if (!row || !row.provider_reference || row.provider !== paymentProvider()) return null
  const credits =
    row.provider === 'preview' && row.provider_reference === `preview-${row.id}`
      ? []
      : await refundEvidence(row, holdForDispute, 'release').catch(() => {
          console.error('Refund review lookup failed')
          return null
        })
  if (!Array.isArray(credits)) return null
  const ordered = credits.toSorted((a, b) => (a.event_reference < b.event_reference ? -1 : 1))
  const digest = createHash('sha256')
    .update(
      JSON.stringify([row.id, row.provider, row.provider_reference, row.usd_minor_units, ordered]),
    )
    .digest('hex')
  const cents = credits.reduce((sum, item) => sum + BigInt(item.usd_minor_units), 0n)
  return { row, credits, digest, cents: String(cents) }
}

export async function requestRefundRelease(
  adminId: string,
  chargeId: string,
  verificationReference: string,
) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(verificationReference)) return null
  const evidence = await inspectRefund(adminId, chargeId, null)
  if (!evidence) return null
  await using tx = await beginTransaction()
  if (!(await lockSettledCharges(tx, [chargeId], adminId))) return null
  if (!(await agreesWithLedger(tx, [{ id: chargeId, credits: evidence.credits }], 'proposal')))
    return null
  const { rows } = await tx<{ id: string }>(sql`/* proposeRefundRelease */
    INSERT INTO refund_releases (charge_id, held_at, reason, evidence_digest, refund_minor_units, verification_reference, requested_by_user_id)
    SELECT h.charge_id, h.created_at, h.reason, ${evidence.digest}, ${evidence.cents}, ${verificationReference}, ${adminId}
    FROM payment_refund_reviews h JOIN payment_charges c ON c.id = h.charge_id
    WHERE h.charge_id = ${chargeId} AND h.created_at = ${evidence.row.held} AND c.provider_reference = ${evidence.row.provider_reference}
    ORDER BY h.charge_id
    ON CONFLICT (charge_id) WHERE cancelled_at IS NULL AND approved_at IS NULL DO NOTHING
    RETURNING id
  `)
  const proposal = rows[0]
  if (!proposal) return null
  await recordAuthorization(tx, adminId, 'request_refund_release', proposal.id)
  await tx.commit()
  return proposal.id
}

export async function decideRefundRelease(
  adminId: string,
  chargeId: string,
  requestId: string,
  action: 'approve' | 'cancel',
) {
  const evidence = action === 'approve' ? await inspectRefund(adminId, chargeId, requestId) : null
  if (action !== 'cancel' && !evidence) return false
  await using tx = await beginTransaction()
  if (!(await lockSettledCharges(tx, [chargeId], adminId))) return false
  if (!evidence) {
    const cancelled = await tx(sql`/* cancelRefundRelease */
      UPDATE refund_releases SET cancelled_by_user_id = ${adminId}, cancelled_at = now()
      WHERE charge_id = ${chargeId} AND id = ${requestId} AND approved_at IS NULL AND cancelled_at IS NULL
    `)
    if (!cancelled.rowCount) return false
  } else {
    const approved = await tx(sql`/* approveRefundRelease */
      WITH released AS (
        DELETE FROM payment_refund_reviews h USING refund_releases r, payment_charges c
        WHERE r.id = ${requestId} AND r.charge_id = ${chargeId} AND h.charge_id = r.charge_id
          AND c.id = h.charge_id AND c.provider_reference = ${evidence.row.provider_reference}
          AND r.held_at = h.created_at AND h.created_at = ${evidence.row.held} AND r.reason = h.reason
          AND r.approved_at IS NULL AND r.cancelled_at IS NULL
          AND r.requested_by_user_id <> ${adminId}
        AND EXISTS (SELECT 1 FROM view_current_authorizations a WHERE a.record_key = r.id
          AND a.decision = 'request_refund_release' AND a.operator_key = r.requested_by_user_id)
          AND r.evidence_digest = ${evidence.digest} AND r.refund_minor_units = ${evidence.cents}
        RETURNING r.id
      )
      UPDATE refund_releases SET approved_at = now(), approved_by_user_id = ${adminId}
      WHERE id IN (SELECT id FROM released)
    `)
    if (approved.rowCount !== 1 || !(await recordCredits(tx, evidence.row, evidence.credits)))
      return false
  }
  await recordAuthorization(tx, adminId, `${action}_refund_release`, requestId)
  await tx.commit()
  return true
}
