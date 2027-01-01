import sql from 'sql-template-strings'
import { beginTransaction, type TransactionQuery } from '../../data-stores/psql/index.mts'
import { monthlyBalances } from './monthly-balances.mts'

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

type Period = { from: string; until: string }
type Boundary = { instant: string | null; id: string | null }
type Active = Boundary & { petition: string | null; charity: string | null; cents: string }
type Archived = Boundary & { cents: string }

// Only the last row of a full page emits a continuation key. Compute it with
// the totals to avoid sorting and scanning each page again.
// Keep the timestamp at PostgreSQL precision. Millisecond Date conversion could replay a page.
async function active(tx: TransactionQuery, period: Period, key?: Active): Promise<bigint> {
  const { rows } = await tx<Active>(sql`/* monthlyActivePledges */
    WITH slice AS (
      SELECT row_number() OVER (ORDER BY pledged_at,owner_user_id,petition_id,charity_id) AS slot,
        pledged_at,owner_user_id,petition_id,charity_id,usd_minor_units
      FROM card_pledges WHERE pledged_at>=${period.from} AND pledged_at<${period.until}
        AND (${key?.instant ?? null}::timestamptz IS NULL OR (pledged_at,owner_user_id,petition_id,charity_id)>
          (${key?.instant ?? null},${key?.id ?? null},${key?.petition ?? null},${key?.charity ?? null}))
      ORDER BY pledged_at,owner_user_id,petition_id,charity_id LIMIT 5000
    )
    SELECT MAX(pledged_at::text) FILTER (WHERE slot=5000) AS instant,
      MAX(owner_user_id::text) FILTER (WHERE slot=5000) AS id,
      MAX(petition_id::text) FILTER (WHERE slot=5000) AS petition,
      MAX(charity_id::text) FILTER (WHERE slot=5000) AS charity,
      COALESCE(SUM(usd_minor_units),0)::text AS cents FROM slice
  `)
  const row = rows[0]
  const rest = row.instant ? await active(tx, period, row) : 0n
  return BigInt(row.cents) + rest
}

async function archived(
  tx: TransactionQuery,
  period: Period,
  withdrawals: boolean,
  key?: Archived,
): Promise<bigint> {
  const { rows } = withdrawals
    ? await tx<Archived>(sql`/* monthlyWithdrawals */
    WITH slice AS (
      SELECT row_number() OVER (ORDER BY revoked_at,id) AS slot,
        revoked_at,id,usd_minor_units FROM revoked_pledges
      WHERE revoked_at>=${period.from} AND revoked_at<${period.until}
        AND (${key?.instant ?? null}::timestamptz IS NULL OR (revoked_at,id)>(${key?.instant ?? null},${key?.id ?? null}))
      ORDER BY revoked_at,id LIMIT 5000
    )
    SELECT MAX(revoked_at::text) FILTER (WHERE slot=5000) AS instant,
      MAX(id::text) FILTER (WHERE slot=5000) AS id,
      COALESCE(SUM(usd_minor_units),0)::text AS cents FROM slice
  `)
    : await tx<Archived>(sql`/* monthlyOriginalPromises */
    WITH slice AS (
      SELECT row_number() OVER (ORDER BY pledged_at,id) AS slot,
        pledged_at,id,usd_minor_units FROM revoked_pledges
      WHERE pledged_at>=${period.from} AND pledged_at<${period.until}
        AND (${key?.instant ?? null}::timestamptz IS NULL OR (pledged_at,id)>(${key?.instant ?? null},${key?.id ?? null}))
      ORDER BY pledged_at,id LIMIT 5000
    )
    SELECT MAX(pledged_at::text) FILTER (WHERE slot=5000) AS instant,
      MAX(id::text) FILTER (WHERE slot=5000) AS id,
      COALESCE(SUM(usd_minor_units),0)::text AS cents FROM slice
  `)
  const row = rows[0]
  const rest = row.instant ? await archived(tx, period, withdrawals, row) : 0n
  return BigInt(row.cents) + rest
}

const fields = {
  settlement: 'settledCents',
  fee: 'feesCents',
  refund: 'refundsCents',
  dispute: 'disputesCents',
  payout: 'payoutsCents',
} as const
type Movement = Boundary & { kind: keyof typeof fields; cents: string }
type Amounts = Record<(typeof fields)[keyof typeof fields], bigint>
async function movements(
  tx: TransactionQuery,
  period: Period,
  amounts: Amounts,
  key?: Movement,
): Promise<void> {
  const { rows } = await tx<Movement>(sql`/* monthlyMovements */
    WITH slice AS (
      SELECT row_number() OVER (ORDER BY recorded_at,id) AS slot,
        recorded_at,id,kind,usd_minor_units FROM payment_entries
      WHERE recorded_at>=${period.from} AND recorded_at<${period.until}
        AND (${key?.instant ?? null}::timestamptz IS NULL OR (recorded_at,id)>(${key?.instant ?? null},${key?.id ?? null}))
      ORDER BY recorded_at,id LIMIT 5000
    )
    SELECT MAX(recorded_at::text) FILTER (WHERE slot=5000) AS instant,
      MAX(id::text) FILTER (WHERE slot=5000) AS id,
      kind,SUM(usd_minor_units)::text AS cents FROM slice GROUP BY kind
  `)
  for (const row of rows) amounts[fields[row.kind]] += BigInt(row.cents)
  const next = rows.find(row => row.instant !== null)
  if (next) await movements(tx, period, amounts, next)
}

async function promises(tx: TransactionQuery, period: Period) {
  const pledged = await active(tx, period)
  const previous = await archived(tx, period, false)
  return {
    newPledgesCents: String(pledged + previous),
    canceledPledgesCents: String(await archived(tx, period, true)),
  }
}

// A cancellation transfers the original pledge between tables. All pages must
// observe the same snapshot or a concurrent transfer could count twice.
export async function monthlyAccounting(month: string) {
  const period = monthWindow(month)
  if (!period) return null
  await using tx = await beginTransaction()
  await tx(sql`/* monthlySnapshot */ SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`)
  const pledges = await promises(tx, period)
  const amounts = {
    settledCents: 0n,
    feesCents: 0n,
    refundsCents: 0n,
    disputesCents: 0n,
    payoutsCents: 0n,
  }
  await movements(tx, period, amounts)
  await tx.commit()
  const { settledCents, feesCents, refundsCents, disputesCents, payoutsCents } = amounts
  return {
    month,
    currentMonth: period.current,
    timeZone: 'UTC',
    inProgress: month === period.current,
    currency: 'USD',
    totals: {
      ...pledges,
      settledCents: String(settledCents),
      feesCents: String(feesCents),
      refundsCents: String(refundsCents),
      disputesCents: String(disputesCents),
      payoutsCents: String(payoutsCents),
      netChangeCents: String(
        settledCents - feesCents - refundsCents - disputesCents - payoutsCents,
      ),
    },
  }
}

export async function monthlyCharities(month: string, cursor?: string) {
  const period = monthWindow(month)
  if (!period) return null
  return {
    scope: 'charityBalances',
    currency: 'USD',
    timeZone: 'UTC',
    testLedger: true,
    month,
    inProgress: month === period.current,
    cursor: cursor ?? null,
    ...(await monthlyBalances(period.from, period.until, cursor)),
  }
}
