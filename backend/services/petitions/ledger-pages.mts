import sql from 'sql-template-strings'
import type { TransactionQuery } from '../../data-stores/psql/index.mts'

function totals() {
  return {
    pledgedCents: 0n,
    pendingCents: 0n,
    declinedCents: 0n,
    uncertainCents: 0n,
    settledCents: 0n,
    feesCents: 0n,
    refundsCents: 0n,
    disputesCents: 0n,
    payoutsCents: 0n,
  }
}
type Totals = ReturnType<typeof totals>

const kinds = {
  settlement: 'settledCents',
  fee: 'feesCents',
  refund: 'refundsCents',
  dispute: 'disputesCents',
  payout: 'payoutsCents',
  ready: 'pendingCents',
  submitted: 'pendingCents',
  declined: 'declinedCents',
  uncertain: 'uncertainCents',
} as const
type Line = {
  pledge: boolean
  target: string | null
  kind: keyof typeof kinds | null
  cents: string
  records: number
  first: string
  second: string | null
  third: string | null
}
type Scope = { charity: string | null; ids: string[]; all: Totals; selected: Map<string, Totals> }
type Position = Line | null | undefined

function add(bucket: Totals, row: Line) {
  const cents = BigInt(row.cents)
  if (row.pledge) bucket.pledgedCents += cents
  if (row.kind) bucket[kinds[row.kind]] += cents
}

// One round trip per pair of pages. Undefined starts a stream and null stops it
// while the other stream continues. Group counts include charges without entries.
async function sumPages(
  tx: TransactionQuery,
  s: Scope,
  pledge?: Position,
  entry?: Position,
): Promise<void> {
  const { rows } =
    s.charity === null
      ? await globalPage(tx, s, pledge, entry)
      : await charityPage(tx, s, pledge, entry)
  let pledges = 0
  let entries = 0
  let lastPledge: Line | null = null
  let lastEntry: Line | null = null
  for (const row of rows) {
    if (row.pledge) {
      pledges += row.records
      lastPledge = row
    } else {
      entries += row.records
      lastEntry = row
    }
    add(s.all, row)
    const selected = row.target && s.selected.get(row.target)
    if (selected) add(selected, row)
  }
  if (pledges === 5000 || entries === 5000)
    await sumPages(tx, s, pledges === 5000 ? lastPledge : null, entries === 5000 ? lastEntry : null)
}

function globalPage(tx: TransactionQuery, s: Scope, p: Position, e: Position) {
  return tx<Line>(sql`/* globalLedgerPage */
    WITH pledges AS (
      SELECT petition_id,owner_user_id,charity_id,usd_minor_units FROM card_pledges
      WHERE ${p !== null} AND (${p?.first ?? null}::uuid IS NULL OR
        (petition_id,owner_user_id,charity_id)>(${p?.first ?? null},${p?.second ?? null},${p?.third ?? null}))
      ORDER BY petition_id,owner_user_id,charity_id LIMIT 5000
    ), boundary AS (
      SELECT petition_id AS first,owner_user_id AS second,charity_id AS third FROM pledges
      ORDER BY petition_id DESC,owner_user_id DESC,charity_id DESC LIMIT 1
    ), entries AS (
      SELECT id,kind,usd_minor_units FROM payment_entries
      WHERE ${e !== null} AND (${e?.first ?? null}::uuid IS NULL OR id>${e?.first ?? null})
      ORDER BY id LIMIT 5000
    )
    SELECT true AS pledge,CASE WHEN petition_id=ANY(${s.ids}::uuid[]) THEN petition_id END AS target,
      NULL::text AS kind,SUM(usd_minor_units)::text AS cents,COUNT(*)::int AS records,first,second,third
    FROM pledges CROSS JOIN boundary GROUP BY target,first,second,third
    UNION ALL
    SELECT false,NULL,kind::text,SUM(usd_minor_units)::text,COUNT(*)::int,
      (SELECT id FROM entries ORDER BY id DESC LIMIT 1),NULL,NULL
    FROM entries GROUP BY kind
  `)
}

function charityPage(tx: TransactionQuery, s: Scope, p: Position, e: Position) {
  return tx<Line>(sql`/* charityLedgerPage */
    WITH pledges AS (
      SELECT petition_id,owner_user_id,charity_id,usd_minor_units FROM card_pledges
      WHERE ${p !== null} AND charity_id=${s.charity} AND (${p?.first ?? null}::uuid IS NULL OR
        (petition_id,owner_user_id)>(${p?.first ?? null},${p?.second ?? null}))
      ORDER BY petition_id,owner_user_id LIMIT 5000
    ), boundary AS (
      SELECT petition_id AS first,owner_user_id AS second FROM pledges
      ORDER BY petition_id DESC,owner_user_id DESC LIMIT 1
    ), entries AS (
      SELECT c.id AS charge,m.id AS entry,c.petition_id,m.kind,m.usd_minor_units
      FROM payment_charges c LEFT JOIN LATERAL (
        SELECT id,kind,usd_minor_units FROM payment_entries
        WHERE charge_id=c.id AND id>CASE WHEN c.id=${e?.first ?? null} THEN ${e?.second ?? null}::uuid
          ELSE '00000000-0000-0000-0000-000000000000'::uuid END
        ORDER BY id LIMIT 5000
      ) m ON true
      WHERE ${e !== null} AND c.charity_id=${s.charity}
        AND c.id>=coalesce(${e?.first ?? null}::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
        AND (c.id IS DISTINCT FROM ${e?.first ?? null}::uuid OR m.id IS NOT NULL)
      ORDER BY c.id,m.id LIMIT 5000
    ), last_movement AS (
      SELECT charge AS first,entry AS second FROM entries ORDER BY charge DESC,entry DESC LIMIT 1
    )
    SELECT true AS pledge,CASE WHEN b.petition_id=ANY(${s.ids}::uuid[]) THEN b.petition_id END AS target,
      CASE WHEN r.petition_id IS NOT NULL THEN NULLIF(COALESCE((SELECT c.state FROM payment_charges c
          WHERE c.owner_user_id=b.owner_user_id AND c.petition_id=b.petition_id
            AND c.charity_id=b.charity_id AND c.state<>'replaced' LIMIT 1),'ready'),'settled')::text END AS kind,
      SUM(b.usd_minor_units)::text AS cents,COUNT(*)::int AS records,first,second,NULL::uuid AS third
    FROM pledges b CROSS JOIN boundary
    LEFT JOIN collection_requests r ON r.petition_id=b.petition_id
    GROUP BY target,kind,first,second
    UNION ALL
    SELECT false,CASE WHEN petition_id=ANY(${s.ids}::uuid[]) THEN petition_id END AS target,
      kind::text,COALESCE(SUM(usd_minor_units),0)::text,COUNT(*)::int,first,second,NULL
    FROM entries CROSS JOIN last_movement GROUP BY target,kind,first,second
  `)
}
function serialize(a: Totals) {
  const balanceCents =
    a.settledCents - a.feesCents - a.refundsCents - a.disputesCents - a.payoutsCents
  return {
    pledgedCents: String(a.pledgedCents),
    pendingCents: String(a.pendingCents),
    declinedCents: String(a.declinedCents),
    uncertainCents: String(a.uncertainCents),
    settledCents: String(a.settledCents),
    feesCents: String(a.feesCents),
    refundsCents: String(a.refundsCents),
    disputesCents: String(a.disputesCents),
    payoutsCents: String(a.payoutsCents),
    balanceCents: String(balanceCents),
  }
}

export async function ledgerPages(tx: TransactionQuery, charity: string | null, ids: string[]) {
  const selected = new Map(ids.map(id => [id, totals()]))
  const scope = { charity, ids, selected, all: totals() }
  await sumPages(tx, scope)
  return {
    totals: serialize(scope.all),
    forPetition(id: string) {
      const bucket = selected.get(id)
      if (!bucket) throw new Error('Petition outside report page')
      return serialize(bucket)
    },
  }
}
