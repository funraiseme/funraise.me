import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

type Totals = {
  charityId: string
  charityName: string
  settledCents: string
  feesCents: string
  refundsCents: string
  disputesCents: string
  payoutsCents: string
  balanceCents: string
  pendingCents: string
  declinedCents: string
  uncertainCents: string
}

export async function paymentAccounting(petitionId: string) {
  const { rows } = await write<Totals>(sql`/* paymentAccounting */
    WITH movements AS (
      SELECT c.charity_id,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'settlement') AS settled,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'fee') AS fees,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'refund') AS refunds,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'dispute') AS disputes,
        SUM(e.usd_minor_units) FILTER (WHERE e.kind = 'payout') AS payouts,
        SUM(CASE WHEN e.kind = 'settlement' THEN e.usd_minor_units ELSE -e.usd_minor_units END) AS balance
      FROM payment_charges AS c JOIN payment_entries AS e ON e.charge_id = c.id
      WHERE c.petition_id = ${petitionId} GROUP BY c.charity_id
    ), attempts AS (
      SELECT p.charity_id,
        SUM(p.usd_minor_units) FILTER (WHERE c.state IS NULL OR c.state IN ('ready','submitted')) AS pending,
        SUM(p.usd_minor_units) FILTER (WHERE c.state = 'declined') AS declined,
        SUM(p.usd_minor_units) FILTER (WHERE c.state = 'uncertain') AS uncertain
      FROM card_pledges AS p JOIN collection_requests AS o USING (petition_id)
      LEFT JOIN payment_charges AS c USING (owner_user_id, petition_id, charity_id)
      WHERE p.petition_id = ${petitionId} AND c.state IS DISTINCT FROM 'replaced' GROUP BY p.charity_id
    )
    SELECT pc.charity_id AS "charityId", t.name AS "charityName",
      COALESCE(m.settled, 0)::text AS "settledCents", COALESCE(m.fees, 0)::text AS "feesCents",
      COALESCE(m.refunds, 0)::text AS "refundsCents", COALESCE(m.disputes, 0)::text AS "disputesCents",
      COALESCE(m.payouts, 0)::text AS "payoutsCents", COALESCE(m.balance, 0)::text AS "balanceCents",
      COALESCE(a.pending, 0)::text AS "pendingCents", COALESCE(a.declined, 0)::text AS "declinedCents",
      COALESCE(a.uncertain, 0)::text AS "uncertainCents"
    FROM petition_charities AS pc JOIN topics AS t ON t.id = pc.charity_id
    LEFT JOIN movements AS m USING (charity_id) LEFT JOIN attempts AS a USING (charity_id)
    WHERE pc.petition_id = ${petitionId} ORDER BY pc.charity_id LIMIT 26
  `)
  if (rows.length > 25) throw new Error('Petition exceeds the beneficiary limit')
  if (!rows.length) return null
  return { currency: 'USD', charities: rows }
}
