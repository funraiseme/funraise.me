import sql from 'sql-template-strings'
import { beginTransaction, type TransactionQuery } from '../../data-stores/psql/index.mts'
import { pageSize } from '../social/pagination.mts'

const fields = {
  settlement: 'settledCents',
  fee: 'feesCents',
  refund: 'refundsCents',
  dispute: 'disputesCents',
  payout: 'payoutsCents',
} as const
type Boundary = { charity: string; charge: string; entry: string | null; size: number }
type Row = Boundary & {
  id: string
  name: string
  kind: keyof typeof fields | null
  opening: string
  cents: string
}
type Balance = { charityId: string; charityName: string; openingCents: bigint } & Record<
  (typeof fields)[keyof typeof fields],
  bigint
>
type Page = { from: string; until: string; cursor?: string; balances: Map<string, Balance> }

function add(page: Page, rows: Row[]) {
  for (const row of rows) {
    // An empty charge or later month advances the scan without creating a beneficiary.
    if (row.kind === null) continue
    const item = page.balances.get(row.id) ?? {
      charityId: row.id,
      charityName: row.name,
      openingCents: 0n,
      settledCents: 0n,
      feesCents: 0n,
      refundsCents: 0n,
      disputesCents: 0n,
      payoutsCents: 0n,
    }
    item.openingCents += BigInt(row.opening)
    item[fields[row.kind]] += BigInt(row.cents)
    page.balances.set(row.id, item)
    if (page.balances.size > pageSize) break
  }
}

// Traverse the charge and entry indexes backwards. A page can end halfway
// through one charge. Do not filter out later entries until after the scan cap.
async function load(tx: TransactionQuery, page: Page, key?: Boundary): Promise<void> {
  const { rows } = await tx<Row>(sql`/* monthlyBalanceSlice */
    WITH slice AS (
      SELECT c.charity_id,c.id AS charge,e.id AS entry,e.recorded_at,e.usd_minor_units,
        CASE WHEN e.recorded_at<${page.until} THEN e.kind END AS kind
      FROM payment_charges c LEFT JOIN LATERAL (
        SELECT id,kind,recorded_at,usd_minor_units FROM payment_entries
        WHERE charge_id=c.id AND id<=CASE WHEN c.id=${key?.charge ?? null} THEN ${key?.entry ?? null}::uuid
          ELSE 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid END
          AND id IS DISTINCT FROM ${key?.entry ?? null}::uuid
        ORDER BY id DESC LIMIT 5000
      ) e ON true
      WHERE (${page.cursor ?? null}::uuid IS NULL OR c.charity_id<${page.cursor ?? null})
        AND (${key?.charity ?? null}::uuid IS NULL OR (c.charity_id,c.id)<= (${key?.charity ?? null},${key?.charge ?? null}))
        AND (c.id IS DISTINCT FROM ${key?.charge ?? null}::uuid OR e.id IS NOT NULL)
      ORDER BY c.charity_id DESC,c.id DESC,e.id DESC LIMIT 5000
    ), boundary AS (
      SELECT charity_id AS charity,charge,entry,(COUNT(*) OVER ())::int AS size
      FROM slice ORDER BY charity_id,charge,entry LIMIT 1
    ), amounts AS (
      SELECT charity_id,kind,
        COALESCE(SUM(CASE WHEN kind='settlement' THEN usd_minor_units ELSE -usd_minor_units END)
          FILTER(WHERE recorded_at<${page.from}),0)::text AS opening,
        COALESCE(SUM(usd_minor_units) FILTER(WHERE recorded_at>=${page.from}),0)::text AS cents
      FROM slice GROUP BY charity_id,kind
    )
    SELECT a.charity_id AS id,t.name,a.kind,a.opening,a.cents,b.charity,b.charge,b.entry,b.size
    FROM amounts a JOIN topics t ON t.id=a.charity_id CROSS JOIN boundary b
    ORDER BY a.charity_id DESC LIMIT 5000
  `)
  add(page, rows)
  if (page.balances.size <= pageSize && rows[0]?.size === 5000) await load(tx, page, rows[0])
}

function serialize(item: Balance) {
  const change =
    item.settledCents - item.feesCents - item.refundsCents - item.disputesCents - item.payoutsCents
  return {
    charityId: item.charityId,
    charityName: item.charityName,
    openingCents: String(item.openingCents),
    closingCents: String(item.openingCents + change),
    netChangeCents: String(change),
    settledCents: String(item.settledCents),
    feesCents: String(item.feesCents),
    refundsCents: String(item.refundsCents),
    disputesCents: String(item.disputesCents),
    payoutsCents: String(item.payoutsCents),
  }
}

export async function monthlyBalances(from: string, until: string, cursor?: string) {
  await using tx = await beginTransaction()
  await tx(
    sql`/* monthlyBalanceSnapshot */ SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`,
  )
  const balances = new Map<string, Balance>()
  await load(tx, { from, until, cursor, balances })
  await tx.commit()
  const rows = Array.from(balances.values())
  return {
    nextCursor: rows.length > pageSize ? rows[pageSize - 1].charityId : null,
    charities: rows.slice(0, pageSize).map(serialize),
  }
}
