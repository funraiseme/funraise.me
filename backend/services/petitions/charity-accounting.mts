import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type Totals = {
  pledgedCents: string
  pendingCents: string
  declinedCents: string
  uncertainCents: string
  settledCents: string
  feesCents: string
  refundsCents: string
  disputesCents: string
  payoutsCents: string
  balanceCents: string
}

type Summary = Totals & {
  charityName: string
  petitionCount: number
  activeCount: number
  rating: string | null
  reviews: number
  petitions: (Totals & { id: string; title: string | null; active: boolean })[]
}

// One primary snapshot keeps moderation, eligibility and recorded grants in sync.
// Aggregate entries independently so multiple deductions never multiply a pledge.
export async function charityAccounting(
  charityId: string,
  cursor: string | undefined,
  activeOnly: boolean,
) {
  const { rows } = await write<Summary>(sql`/* charityAccounting */
    WITH movements AS (
      SELECT c.petition_id,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'settlement') AS settled,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'fee') AS fees,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'refund') AS refunds,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'dispute') AS disputes,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'payout') AS payouts
      FROM payment_charges c JOIN payment_entries e ON e.charge_id = c.id
      WHERE c.charity_id = ${charityId}
      GROUP BY c.petition_id
    ), attempts AS (
      SELECT p.petition_id,
        SUM(p.usd_minor_units) FILTER (WHERE c.state IS NULL OR c.state IN ('ready','submitted')) AS pending,
        SUM(p.usd_minor_units) FILTER (WHERE c.state = 'declined') AS declined,
        SUM(p.usd_minor_units) FILTER (WHERE c.state = 'uncertain') AS uncertain
      FROM card_pledges p JOIN collection_requests r USING (petition_id)
      LEFT JOIN payment_charges c USING (owner_user_id, petition_id, charity_id)
      WHERE p.charity_id = ${charityId} AND c.state IS DISTINCT FROM 'replaced' GROUP BY p.petition_id
    ), allocation AS (
      SELECT v.petition_id AS id, CASE WHEN h.post_id IS NULL THEN p.title END AS title,
        h.post_id IS NULL AND verified.charity_id IS NOT NULL AND done.petition_id IS NULL
          AND (d.expires_at IS NULL OR d.expires_at > statement_timestamp()) AS active,
        COALESCE(b.pending,0) AS pending, COALESCE(b.declined,0) AS declined,
        COALESCE(b.uncertain,0) AS uncertain,
        v.pledged_cents AS pledged, COALESCE(m.settled,0) AS settled,
        COALESCE(m.fees,0) AS fees, COALESCE(m.refunds,0) AS refunds,
        COALESCE(m.disputes,0) AS disputes, COALESCE(m.payouts,0) AS payouts
      FROM view_petition_charities v JOIN posts p ON p.id = v.petition_id
      LEFT JOIN verified_charities verified ON verified.charity_id = v.charity_id
      LEFT JOIN hidden_posts h ON h.post_id = p.id
      LEFT JOIN petition_completions done ON done.petition_id = p.id
      LEFT JOIN petition_deadlines d ON d.petition_id = p.id
      LEFT JOIN attempts b ON b.petition_id = p.id
      LEFT JOIN movements m ON m.petition_id = p.id
      WHERE v.charity_id = ${charityId}
        AND (h.post_id IS NULL OR v.pledged_cents > 0 OR m.petition_id IS NOT NULL)
    ), selected AS (
      SELECT a.id, a.title, a.active, a.pledged::text AS "pledgedCents",
        a.pending::text AS "pendingCents", a.declined::text AS "declinedCents",
        a.uncertain::text AS "uncertainCents",
        a.settled::text AS "settledCents", a.fees::text AS "feesCents",
        a.refunds::text AS "refundsCents", a.disputes::text AS "disputesCents",
        a.payouts::text AS "payoutsCents",
        (a.settled-a.fees-a.refunds-a.disputes-a.payouts)::text AS "balanceCents"
      FROM allocation a
      WHERE (${!activeOnly} OR a.active)
        AND (${cursor ?? null}::uuid IS NULL OR a.id < ${cursor ?? null})
      ORDER BY a.id DESC LIMIT ${pageSize + 1}
    ), ratings AS (
      SELECT COUNT(*)::integer AS reviews, ROUND(AVG(d.rating),1)::text AS rating
      FROM post_details d JOIN posts p ON p.id = d.post_id
      JOIN topic_review_settings s ON s.type = 'charity' AND s.is_enabled
      WHERE d.topic_id = ${charityId} AND p.type = 'review'
        AND NOT EXISTS (SELECT 1 FROM hidden_posts h WHERE h.post_id = d.post_id)
    )
    SELECT t.name AS "charityName", r.reviews, r.rating,
      COUNT(a.id)::integer AS "petitionCount", (COUNT(a.id) FILTER (WHERE a.active))::integer AS "activeCount",
      COALESCE(SUM(a.pending),0)::text AS "pendingCents", COALESCE(SUM(a.declined),0)::text AS "declinedCents",
      COALESCE(SUM(a.uncertain),0)::text AS "uncertainCents",
      COALESCE(SUM(a.pledged),0)::text AS "pledgedCents", COALESCE(SUM(a.settled),0)::text AS "settledCents",
      COALESCE(SUM(a.fees),0)::text AS "feesCents", COALESCE(SUM(a.refunds),0)::text AS "refundsCents",
      COALESCE(SUM(a.disputes),0)::text AS "disputesCents", COALESCE(SUM(a.payouts),0)::text AS "payoutsCents",
      COALESCE(SUM(a.settled-a.fees-a.refunds-a.disputes-a.payouts),0)::text AS "balanceCents",
      COALESCE((SELECT json_agg(s ORDER BY s.id DESC) FROM selected s),'[]') AS petitions
    FROM topics t CROSS JOIN ratings r LEFT JOIN allocation a ON true
    WHERE t.id = ${charityId} AND t.type = 'charity'
    GROUP BY t.id, r.reviews, r.rating
  `)
  if (!rows.length) return null
  const { charityName, petitions, activeCount, petitionCount, rating, reviews, ...totals } = rows[0]
  const { items, nextCursor } = page(petitions)
  return {
    charityId,
    charityName,
    currency: 'USD',
    totals,
    activeCount,
    petitionCount,
    rating,
    reviews,
    petitions: items,
    nextCursor,
  }
}
