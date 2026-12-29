import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

export async function resolvePaymentNotice(
  adminId: string,
  chargeId: string,
  attempt: number,
  claimedAt: string,
  decision: 'accepted' | 'retry',
  verificationReference: string,
) {
  const time = Date.parse(claimedAt)
  if (
    !Number.isInteger(attempt) ||
    attempt < 1 ||
    attempt > 5 ||
    (decision !== 'accepted' && decision !== 'retry') ||
    (decision === 'retry' && attempt === 5) ||
    !Number.isFinite(time) ||
    new Date(time).toISOString() !== claimedAt ||
    !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(verificationReference)
  )
    return false

  // Attempt numbers never repeat. The API exposes milliseconds, while the audit retains
  // the entire database timestamp. Only the winner of the conditional update records a review.
  const retry = decision === 'retry'
  const result = await write(sql`/* resolvePaymentNotice */
    WITH reviewed AS (
      UPDATE payment_notification_deliveries n
      SET claimed_at = CASE WHEN ${retry} THEN NULL ELSE n.claimed_at END,
          sent_at = CASE WHEN ${retry} THEN NULL ELSE now() END,
          next_attempt_at = CASE WHEN ${retry} THEN now() ELSE n.next_attempt_at END
      WHERE n.charge_id = ${chargeId} AND n.attempts = ${attempt} AND n.sent_at IS NULL
        AND n.claimed_at < now() - INTERVAL '15 minutes'
        AND n.claimed_at >= ${claimedAt}::timestamptz
        AND n.claimed_at < ${claimedAt}::timestamptz + INTERVAL '1 millisecond'
        AND EXISTS (SELECT 1 FROM payment_charges c WHERE c.id = n.charge_id AND c.state IN ('settled','declined','replaced'))
        AND EXISTS (SELECT 1 FROM users u WHERE u.id = ${adminId} AND u.role = 'admin'
          AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id))
        AND (NOT ${retry} OR NOT EXISTS (
          SELECT 1 FROM payment_notice_reviews r WHERE r.charge_id = n.charge_id AND r.decision = 'retry'
        ))
      RETURNING n.charge_id, n.attempts, OLD.claimed_at
    ), resolution AS (
      INSERT INTO payment_notice_reviews (charge_id, attempt, claimed_at, decision, verification_reference, reviewed_by_user_id)
      SELECT charge_id, attempts, claimed_at, ${decision}, ${verificationReference}, ${adminId}
      FROM reviewed ORDER BY charge_id RETURNING id
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT ${decision}, ${adminId}::uuid, id FROM resolution
  `)
  return result.rowCount === 1
}
