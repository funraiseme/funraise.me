import { pageSize } from '../social/pagination.mts'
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

function monthWindow(month: string) {
  const current = currentMonth()
  if (!/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/u.test(month) || month > current) return null
  const from = `${month}-01T00:00:00.000Z`
  const end = new Date(from)
  end.setUTCMonth(end.getUTCMonth() + 1)
  const until = end.toISOString()
  return { from, until, current }
}

// A cancellation moves a pledge to revoked_pledges. Count its original promise
// in its original month and its cancellation separately in the withdrawal month.
// One statement keeps both sides of that transfer on the same snapshot.
export async function monthlyAccounting(month: string) {
  const period = monthWindow(month)
  if (!period) return null
  const { from, until, current } = period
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

type Balance = {
  charityId: string
  charityName: string
  openingCents: string
  closingCents: string
  netChangeCents: string
  settledCents: string
  feesCents: string
  refundsCents: string
  disputesCents: string
  payoutsCents: string
}

// Include dormant balances. Entries at midnight belong to the next month.
// Select the beneficiaries first so older pages never aggregate earlier pages.
export async function monthlyCharities(month: string, cursor?: string) {
  const period = monthWindow(month)
  if (!period) return null
  const { from, until, current } = period
  const { rows } = await read<Balance>(sql`/* monthlyCharities */
    WITH beneficiaries AS (
      SELECT t.id, t.name FROM topics t
      WHERE t.type = 'charity' AND (${cursor ?? null}::uuid IS NULL OR t.id < ${cursor ?? null})
        AND EXISTS (
          SELECT 1 FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
          WHERE c.charity_id=t.id AND e.recorded_at < ${until}
        )
      ORDER BY t.id DESC LIMIT ${pageSize + 1}
    ), movements AS (
      SELECT b.id,b.name,e.kind,e.recorded_at >= ${from} AS included,e.usd_minor_units AS cents,
        CASE WHEN e.kind='settlement' THEN e.usd_minor_units ELSE -e.usd_minor_units END AS change
      FROM beneficiaries b JOIN payment_charges c ON c.charity_id=b.id
      JOIN payment_entries e ON e.charge_id=c.id WHERE e.recorded_at < ${until}
    )
    SELECT id AS "charityId",name AS "charityName",
      COALESCE(SUM(change) FILTER (WHERE NOT included),0)::text AS "openingCents",
      COALESCE(SUM(cents) FILTER (WHERE included AND kind='settlement'),0)::text AS "settledCents",
      COALESCE(SUM(cents) FILTER (WHERE included AND kind='fee'),0)::text AS "feesCents",
      COALESCE(SUM(cents) FILTER (WHERE included AND kind='refund'),0)::text AS "refundsCents",
      COALESCE(SUM(cents) FILTER (WHERE included AND kind='dispute'),0)::text AS "disputesCents",
      COALESCE(SUM(cents) FILTER (WHERE included AND kind='payout'),0)::text AS "payoutsCents",
      COALESCE(SUM(change) FILTER (WHERE included),0)::text AS "netChangeCents",
      SUM(change)::text AS "closingCents"
    FROM movements GROUP BY id,name ORDER BY id DESC LIMIT ${pageSize + 1}
  `)
  const nextCursor = rows.length > pageSize ? rows[pageSize - 1].charityId : null
  return {
    scope: 'charityBalances',
    currency: 'USD',
    timeZone: 'UTC',
    testLedger: true,
    month,
    inProgress: month === current,
    cursor: cursor ?? null,
    nextCursor,
    charities: rows.slice(0, pageSize),
  }
}
