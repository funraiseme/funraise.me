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
  refundReview: string | null
  refundedCents: string
  requestedAt: Date
  claimedAt: Date | null
  reference: string | null
  noticeClaimedAt: Date | null
  sentAt: Date | null
  attempts: number | null
}

export async function paymentOperations(state?: string, cursor?: string) {
  const filter = state === 'refunds' ? 'settled' : (state ?? null)
  const { rows } = await write<Charge>(sql`/* paymentOperations */
    SELECT c.id, c.petition_id AS "petitionId", t.name AS charity, p.usd_minor_units::text AS cents,
      c.state = 'ready' AND eligible.charge_id IS NULL AS held,
      review.reason AS "refundReview",
      (SELECT COALESCE(SUM(e.usd_minor_units), 0)::text FROM payment_entries e
        WHERE e.charge_id = c.id AND e.kind = 'refund') AS "refundedCents",
      m.provider, c.state, o.requested_at AS "requestedAt", c.claimed_at AS "claimedAt",
      c.provider_reference AS reference, n.claimed_at AS "noticeClaimedAt",
      n.sent_at AS "sentAt", n.attempts
    FROM payment_charges c
    JOIN card_pledges p USING (owner_user_id, petition_id, charity_id)
    JOIN payment_methods m USING (owner_user_id, card_id)
    JOIN topics t ON t.id = c.charity_id
    JOIN collection_requests o ON o.petition_id = c.petition_id
    LEFT JOIN payment_refund_reviews review ON review.charge_id = c.id
    LEFT JOIN view_collectible_charges eligible ON eligible.charge_id = c.id
    LEFT JOIN payment_notification_deliveries n ON n.charge_id = c.id
    WHERE (${filter}::charge_states IS NULL OR c.state = ${filter})
      AND (${state !== 'refunds'} OR review.charge_id IS NOT NULL)
      AND (${cursor ?? null}::uuid IS NULL OR c.id < ${cursor ?? null})
    ORDER BY c.id DESC LIMIT ${pageSize + 1}
  `)
  return page(rows)
}
