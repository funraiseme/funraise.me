import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { currentMonth } from './monthly.mts'

export function reportYear(value: unknown) {
  const current = currentMonth().slice(0, 4)
  if (typeof value !== 'string' || !/^[1-9]\d{3}$/u.test(value) || value > current) return null
  return {
    from: `${value}-01-01T00:00:00Z`,
    until: `${Number(value) + 1}-01-01T00:00:00Z`,
    metadata: {
      year: value,
      timeZone: 'UTC',
      currency: 'USD',
      testLedger: true,
      taxReceipt: false,
      inProgress: value === current,
    },
  }
}

type Period = NonNullable<ReturnType<typeof reportYear>>
type Receipts = { settledCents: string; refundsCents: string }
type Monthly = Receipts & { month: string }
type Reconciliation = Receipts & {
  charityId: string
  charityName: string
  openingCents: string
  feesCents: string
  disputesCents: string
  payoutsCents: string
  closingCents: string
}

// A refund belongs to the year it was recorded even if its sale settled last year.
// Keep totals exact across all months, including years with only refunds.
export async function donorStatement(owner: string, { from, until, metadata }: Period) {
  const { rows } = await write<Monthly>(sql`/* donorStatement */
    SELECT to_char(e.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
      COALESCE(SUM(e.usd_minor_units) FILTER (WHERE e.kind='settlement'),0)::text AS "settledCents",
      COALESCE(SUM(e.usd_minor_units) FILTER (WHERE e.kind='refund'),0)::text AS "refundsCents"
    FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
    WHERE c.owner_user_id=${owner} AND e.recorded_at >= ${from} AND e.recorded_at < ${until}
      AND e.kind IN ('settlement','refund')
    GROUP BY month ORDER BY month LIMIT 12
  `)
  let settled = 0n
  let refunds = 0n
  for (const row of rows) {
    settled += BigInt(row.settledCents)
    refunds += BigInt(row.refundsCents)
  }
  return {
    ...metadata,
    scope: 'myPayments',
    months: rows,
    totals: {
      settledCents: String(settled),
      refundsCents: String(refunds),
      netCents: String(settled - refunds),
    },
  }
}

// Only posted payouts count as grants paid. Pending proposals and donor-level
// references never enter the public projection. Use one snapshot for both balances.
export async function grantReconciliation(petitionId: string, { from, until, metadata }: Period) {
  const { rows } = await write<Reconciliation>(sql`/* grantReconciliation */
    WITH ledger AS (
      SELECT c.charity_id,e.kind,e.recorded_at,e.usd_minor_units,
        CASE WHEN e.kind='settlement' THEN e.usd_minor_units ELSE -e.usd_minor_units END AS change
      FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
      WHERE c.petition_id=${petitionId} AND e.recorded_at < ${until}
    )
    SELECT pc.charity_id AS "charityId", t.name AS "charityName",
      COALESCE(SUM(l.change) FILTER (WHERE l.recorded_at < ${from}),0)::text AS "openingCents",
      COALESCE(SUM(l.usd_minor_units) FILTER (WHERE l.recorded_at >= ${from} AND l.kind='settlement'),0)::text AS "settledCents",
      COALESCE(SUM(l.usd_minor_units) FILTER (WHERE l.recorded_at >= ${from} AND l.kind='fee'),0)::text AS "feesCents",
      COALESCE(SUM(l.usd_minor_units) FILTER (WHERE l.recorded_at >= ${from} AND l.kind='refund'),0)::text AS "refundsCents",
      COALESCE(SUM(l.usd_minor_units) FILTER (WHERE l.recorded_at >= ${from} AND l.kind='dispute'),0)::text AS "disputesCents",
      COALESCE(SUM(l.usd_minor_units) FILTER (WHERE l.recorded_at >= ${from} AND l.kind='payout'),0)::text AS "payoutsCents",
      COALESCE(SUM(l.change),0)::text AS "closingCents"
    FROM petition_charities pc JOIN topics t ON t.id=pc.charity_id
    LEFT JOIN ledger l ON l.charity_id=pc.charity_id
    WHERE pc.petition_id=${petitionId} GROUP BY pc.charity_id,t.name ORDER BY pc.charity_id LIMIT 26
  `)
  if (rows.length > 25) throw new Error('Petition exceeds the beneficiary limit')
  return rows.length ? { ...metadata, scope: 'grants', petitionId, charities: rows } : null
}
