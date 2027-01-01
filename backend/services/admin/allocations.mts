import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type Allocation = {
  id: string
  charityName: string
  proposedCents: string
  approvedCents: string
  pendingCents: string
  payoutsCents: string
  outstanding: number
  unmatched: number
}

// Outstanding allocations are authorizations, never ledger deductions. Check
// each posted transfer against its exact allocation, even if totals happen to match.
export async function grantAllocations(cursor?: string) {
  const { rows } = await write<Allocation>(sql`/* grantAllocations */
    WITH beneficiaries AS (
      SELECT t.id, t.name FROM topics t
      WHERE t.type='charity' AND (${cursor ?? null}::uuid IS NULL OR t.id < ${cursor ?? null})
        AND EXISTS (
          SELECT 1 FROM payment_charges c WHERE c.charity_id=t.id AND (
            EXISTS (SELECT 1 FROM grant_requests g WHERE g.charge_id=c.id AND g.cancelled_at IS NULL)
            OR EXISTS (SELECT 1 FROM payment_entries e WHERE e.charge_id=c.id AND e.kind='payout')
          )
        )
      ORDER BY t.id DESC LIMIT ${pageSize + 1}
    ), pending AS (
      SELECT b.id,COUNT(*)::integer AS outstanding,
        SUM(g.usd_minor_units) FILTER (WHERE g.approved_at IS NULL AND NOT g.stale) AS proposed,
        SUM(g.usd_minor_units) FILTER (WHERE g.approved_at IS NOT NULL AND NOT g.stale AND tr.grant_request_id IS NULL) AS approved,
        SUM(g.usd_minor_units) FILTER (WHERE tr.grant_request_id IS NOT NULL) AS pending
      FROM beneficiaries b JOIN payment_charges c ON c.charity_id=b.id
      JOIN view_pending_grants g ON g.charge_id=c.id
      LEFT JOIN grant_transfers tr ON tr.grant_request_id=g.id
      GROUP BY b.id
    ), transfers AS (
      SELECT b.id,SUM(e.usd_minor_units) AS paid,
        (COUNT(*) FILTER (WHERE g.id IS NULL))::integer AS unmatched
      FROM beneficiaries b JOIN payment_charges c ON c.charity_id=b.id
      JOIN payment_entries e ON e.charge_id=c.id AND e.kind='payout'
      LEFT JOIN grant_requests g ON g.entry_id=e.id AND g.charge_id=e.charge_id
        AND g.usd_minor_units=e.usd_minor_units AND g.approved_at IS NOT NULL AND g.cancelled_at IS NULL
      GROUP BY b.id
    )
    SELECT b.id,b.name AS "charityName",COALESCE(p.outstanding,0) AS outstanding,
      COALESCE(p.proposed,0)::text AS "proposedCents",COALESCE(p.approved,0)::text AS "approvedCents",
      COALESCE(p.pending,0)::text AS "pendingCents",
      COALESCE(t.paid,0)::text AS "payoutsCents",COALESCE(t.unmatched,0) AS unmatched
    FROM beneficiaries b LEFT JOIN pending p USING (id) LEFT JOIN transfers t USING (id)
    ORDER BY b.id DESC LIMIT ${pageSize + 1}
  `)
  return page(rows)
}
