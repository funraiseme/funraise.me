import sql from 'sql-template-strings'
import { read } from '../../data-stores/psql/index.mts'

type MonthTotals = {
  newPledgesCents: string
  canceledPledgesCents: string
  settledCents: string
  feesCents: string
  refundsCents: string
  disputesCents: string
  payoutsCents: string
  netChangeCents: string
}

export function currentMonth() {
  return new Date().toISOString().slice(0, 7)
}

// A cancellation moves a pledge to revoked_pledges. Count its original promise
// in its original month and its cancellation separately in the withdrawal month.
// One statement keeps both sides of that transfer on the same snapshot.
export async function monthlyAccounting(month: string) {
  const current = currentMonth()
  if (!/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/u.test(month) || month > current) return null
  const from = `${month}-01T00:00:00.000Z`
  const end = new Date(from)
  end.setUTCMonth(end.getUTCMonth() + 1)
  const until = end.toISOString()
  const { rows } = await read<MonthTotals>(sql`/* monthlyAccounting */
    SELECT (
      (SELECT COALESCE(SUM(usd_minor_units), 0) FROM card_pledges
        WHERE pledged_at >= ${from} AND pledged_at < ${until}) +
      (SELECT COALESCE(SUM(usd_minor_units), 0) FROM revoked_pledges
        WHERE pledged_at >= ${from} AND pledged_at < ${until})
    )::text AS "newPledgesCents",
    (SELECT COALESCE(SUM(usd_minor_units), 0)::text FROM revoked_pledges
      WHERE revoked_at >= ${from} AND revoked_at < ${until}) AS "canceledPledgesCents",
    COALESCE(SUM(usd_minor_units) FILTER (WHERE kind = 'settlement'), 0)::text AS "settledCents",
    COALESCE(SUM(usd_minor_units) FILTER (WHERE kind = 'fee'), 0)::text AS "feesCents",
    COALESCE(SUM(usd_minor_units) FILTER (WHERE kind = 'refund'), 0)::text AS "refundsCents",
    COALESCE(SUM(usd_minor_units) FILTER (WHERE kind = 'dispute'), 0)::text AS "disputesCents",
    COALESCE(SUM(usd_minor_units) FILTER (WHERE kind = 'payout'), 0)::text AS "payoutsCents",
    COALESCE(SUM(CASE WHEN kind = 'settlement' THEN usd_minor_units ELSE -usd_minor_units END), 0)::text AS "netChangeCents"
    FROM payment_entries WHERE recorded_at >= ${from} AND recorded_at < ${until}
  `)
  return {
    month,
    currentMonth: current,
    timeZone: 'UTC',
    inProgress: month === current,
    currency: 'USD',
    totals: rows[0],
  }
}
