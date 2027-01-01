import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type Charge = {
  id: string
  petitionId: string
  charity: string
  cents: string
  provider: string
  state: string
  held: boolean
  availableCents: string
  verified: boolean
  grant: {
    id: string
    cents: string
    transferReference: string | null
    startedAt: string | null
    verificationReference: string
    requestedBy: string
    approved: boolean
    stale: boolean
  } | null
  disputeHeld: boolean
  disputeReview: {
    id: string
    clear: boolean
    request: {
      id: string
      requestedBy: string
      verificationReference: string
      stale: boolean
    } | null
  } | null
  refundReview: string | null
  refundRequest: {
    id: string
    requestedBy: string
    verificationReference: string
    refundCents: string
    stale: boolean
  } | null
  refundedCents: string
  requestedAt: Date
  claimedAt: Date | null
  reference: string | null
  noticeReviewable: boolean
  noticeRetryAvailable: boolean
  noticeClaimedAt: Date | null
  sentAt: Date | null
  attempts: number | null
}

export async function paymentOperations(state?: string, cursor?: string, charity?: string) {
  const filter =
    state === 'refunds' || state === 'disputes' || state === 'grants'
      ? 'settled'
      : state === 'review'
        ? null
        : (state ?? null)
  const { rows } = await write<Charge>(sql`/* paymentOperations */
    SELECT c.id, c.petition_id AS "petitionId", t.name AS charity, pledge.usd_minor_units::text AS cents,
      c.state = 'ready' AND eligible.charge_id IS NULL AS held,
      COALESCE((SELECT b.available_minor_units FROM view_grant_balances b
        WHERE b.charge_id = c.id), 0)::text AS "availableCents",
      v.charity_id IS NOT NULL AND (g.id IS NULL OR g.charity_verified_at = v.verified_at) AS verified,
      CASE WHEN g.id IS NOT NULL THEN jsonb_build_object(
        'transferReference', tr.reference, 'startedAt', tr.started_at,
        'id', g.id, 'cents', g.usd_minor_units::text, 'verificationReference', g.verification_reference,
        'requestedBy', g.requested_by_user_id, 'stale', g.stale,'approved', g.approved_at IS NOT NULL AND NOT g.stale) END AS grant,
      d.charge_id IS NOT NULL AS "disputeHeld",
      CASE WHEN obs.id IS NOT NULL THEN jsonb_build_object(
        'id', obs.id, 'clear', obs.cleared_at IS NOT NULL AND
          (dr.id IS NULL OR dr.cleared_at IS NOT DISTINCT FROM obs.cleared_at),
        'request', CASE WHEN dr.id IS NOT NULL THEN jsonb_build_object(
          'id', dr.id, 'requestedBy', dr.requested_by_user_id,
          'stale', NOT EXISTS (SELECT 1 FROM view_current_authorizations a WHERE a.record_key = dr.id
          AND a.decision = 'request_dispute_release' AND a.operator_key = dr.requested_by_user_id),
          'verificationReference', dr.verification_reference) END) END AS "disputeReview",
      review.reason AS "refundReview",
      CASE WHEN rr.id IS NOT NULL THEN jsonb_build_object(
        'id', rr.id, 'requestedBy', rr.requested_by_user_id,
        'stale', NOT EXISTS (SELECT 1 FROM view_current_authorizations a WHERE a.record_key = rr.id
          AND a.decision = 'request_refund_release' AND a.operator_key = rr.requested_by_user_id),
          'verificationReference', rr.verification_reference,
        'refundCents', rr.refund_minor_units::text) END AS "refundRequest",
      (SELECT COALESCE(SUM(e.usd_minor_units), 0)::text FROM payment_entries e
        WHERE e.charge_id = c.id AND e.kind = 'refund') AS "refundedCents",
      pledge.provider, c.state, o.requested_at AS "requestedAt", c.claimed_at AS "claimedAt",
      c.provider_reference AS reference, n.claimed_at AS "noticeClaimedAt",
      COALESCE(n.sent_at IS NULL AND n.claimed_at < now() - interval '15 minutes',false) AS "noticeReviewable",
      COALESCE(n.attempts < 5 AND NOT EXISTS (
        SELECT 1 FROM payment_notice_reviews nr WHERE nr.charge_id = c.id AND nr.decision = 'retry'
      ),false) AS "noticeRetryAvailable",
      n.sent_at AS "sentAt", n.attempts
    FROM payment_charges c
    -- Keep the ordered charge scan. Each charge has at most one matching pledge and method.
    JOIN LATERAL (
      SELECT p.usd_minor_units, m.provider
      FROM card_pledges p JOIN payment_methods m USING (owner_user_id, card_id)
      WHERE p.owner_user_id = c.owner_user_id AND p.petition_id = c.petition_id AND p.charity_id = c.charity_id
      LIMIT 1
    ) pledge ON true
    JOIN topics t ON t.id = c.charity_id
    JOIN collection_requests o ON o.petition_id = c.petition_id
    LEFT JOIN verified_charities v ON v.charity_id = c.charity_id
    LEFT JOIN view_pending_grants g ON g.charge_id = c.id
    LEFT JOIN grant_transfers tr ON tr.grant_request_id = g.id
    LEFT JOIN payment_dispute_reviews d ON d.charge_id = c.id
    LEFT JOIN dispute_observations obs ON obs.charge_id = d.charge_id
    LEFT JOIN dispute_releases dr ON dr.charge_id = d.charge_id AND dr.cancelled_at IS NULL AND dr.approved_at IS NULL
    LEFT JOIN payment_refund_reviews review ON review.charge_id = c.id
    LEFT JOIN refund_releases rr ON rr.charge_id = review.charge_id AND rr.cancelled_at IS NULL AND rr.approved_at IS NULL
    LEFT JOIN view_collectible_charges eligible ON eligible.charge_id = c.id
    LEFT JOIN payment_notification_deliveries n ON n.charge_id = c.id
    WHERE (${filter}::charge_states IS NULL OR c.state = ${filter})
      AND (${state !== 'review'} OR EXISTS (SELECT 1 FROM view_payment_reviews r WHERE r.charge_id = c.id))
      AND (${state !== 'disputes'} OR d.charge_id IS NOT NULL)
      AND (${state !== 'refunds'} OR review.charge_id IS NOT NULL)
      AND (${state !== 'grants'} OR g.id IS NOT NULL)
      AND (${charity ?? null}::uuid IS NULL OR c.charity_id=${charity ?? null})
      AND (${cursor ?? null}::uuid IS NULL OR c.id < ${cursor ?? null})
    ORDER BY c.id DESC LIMIT ${pageSize + 1}
  `)
  return page(rows)
}
