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
type Line = {
  target?: string | null
  kind: keyof Totals | null
  cents: string
  first: string
  second?: string
  third?: string
}
type Scope = { charity: string | null; ids: string[]; all: Totals; selected: Map<string, Totals> }

function add(scope: Scope, rows: Line[]) {
  for (const { target, kind, cents } of rows) {
    if (!kind) continue
    scope.all[kind] += BigInt(cents)
    const item = target && scope.selected.get(target)
    if (item) item[kind] += BigInt(cents)
  }
  return rows.at(-1)
}

// Sum inside each bounded page. Only the displayed petitions need individual buckets.
async function globalPledges(tx: TransactionQuery, s: Scope, key?: Line): Promise<void> {
  const { rows } = await tx<Line>(sql`/* globalPledgeSlice */
    WITH slice AS (
      SELECT petition_id,owner_user_id,charity_id,usd_minor_units
      FROM card_pledges
      WHERE (${key?.first ?? null}::uuid IS NULL OR
        (petition_id,owner_user_id,charity_id)>(${key?.first ?? null},${key?.second ?? null},${key?.third ?? null}))
      ORDER BY petition_id,owner_user_id,charity_id LIMIT 5000
    ), boundary AS (
      SELECT petition_id AS first,owner_user_id AS second,charity_id AS third FROM slice
      ORDER BY petition_id DESC,owner_user_id DESC,charity_id DESC LIMIT 1
    )
    SELECT CASE WHEN petition_id=ANY(${s.ids}::uuid[]) THEN petition_id END AS target,
      'pledgedCents' AS kind,SUM(usd_minor_units)::text AS cents,first,second,third
    FROM slice CROSS JOIN boundary GROUP BY target,first,second,third
  `)
  const next = add(s, rows)
  if (next) await globalPledges(tx, s, next)
}

async function charityPledges(tx: TransactionQuery, s: Scope, key?: Line): Promise<void> {
  const { rows } = await tx<Line>(sql`/* charityPledgeSlice */
    WITH slice AS (
      SELECT petition_id,owner_user_id,charity_id,usd_minor_units
      FROM card_pledges WHERE charity_id=${s.charity} AND (${key?.first ?? null}::uuid IS NULL OR
        (petition_id,owner_user_id)>(${key?.first ?? null},${key?.second ?? null}))
      ORDER BY petition_id,owner_user_id LIMIT 5000
    ), boundary AS (
      SELECT petition_id AS first,owner_user_id AS second FROM slice
      ORDER BY petition_id DESC,owner_user_id DESC LIMIT 1
    )
    SELECT CASE WHEN p.petition_id=ANY(${s.ids}::uuid[]) THEN p.petition_id END AS target,
      CASE WHEN r.petition_id IS NOT NULL THEN
        CASE COALESCE((SELECT c.state FROM payment_charges c
          WHERE c.owner_user_id=p.owner_user_id AND c.petition_id=p.petition_id
            AND c.charity_id=p.charity_id AND c.state<>'replaced' LIMIT 1),'ready')
        WHEN 'declined' THEN 'declinedCents' WHEN 'uncertain' THEN 'uncertainCents'
        WHEN 'ready' THEN 'pendingCents' WHEN 'submitted' THEN 'pendingCents'
        ELSE 'pledgedCents' END ELSE 'pledgedCents' END AS kind,
      SUM(p.usd_minor_units)::text AS cents,first,second
    FROM slice p CROSS JOIN boundary
    LEFT JOIN collection_requests r ON r.petition_id=p.petition_id
    GROUP BY target,kind,first,second LIMIT 5000
  `)
  // A pending, uncertain or declined pledge also contributes to promised dollars.
  for (const row of rows) {
    if (row.kind !== 'pledgedCents') add(s, [{ ...row, kind: 'pledgedCents' }])
  }
  const next = add(s, rows)
  if (next) await charityPledges(tx, s, next)
}

const kinds = {
  settlement: 'settledCents',
  fee: 'feesCents',
  refund: 'refundsCents',
  dispute: 'disputesCents',
  payout: 'payoutsCents',
} as const
type Movement = Omit<Line, 'kind'> & { kind: keyof typeof kinds | null }
async function movements(tx: TransactionQuery, s: Scope, key?: Line): Promise<void> {
  const { rows } =
    s.charity === null
      ? await tx<Movement>(sql`/* globalLedgerSlice */
    WITH slice AS (
      SELECT id,kind,usd_minor_units FROM payment_entries
      WHERE (${key?.first ?? null}::uuid IS NULL OR id>${key?.first ?? null})
      ORDER BY id LIMIT 5000
    )
    SELECT kind,SUM(usd_minor_units)::text AS cents,
      (SELECT id FROM slice ORDER BY id DESC LIMIT 1) AS first
    FROM slice GROUP BY kind
  `)
      : await tx<Movement>(sql`/* charityLedgerSlice */
    WITH slice AS (
      SELECT c.id AS charge,e.id AS entry,c.petition_id,e.kind,e.usd_minor_units
      FROM payment_charges c LEFT JOIN LATERAL (
        SELECT id,kind,usd_minor_units FROM payment_entries
        WHERE charge_id=c.id AND (c.id IS DISTINCT FROM ${key?.first ?? null}::uuid OR id>${key?.second ?? null})
        ORDER BY id LIMIT 5000
      ) e ON true
      WHERE c.charity_id=${s.charity} AND (${key?.first ?? null}::uuid IS NULL OR
        c.id>${key?.first ?? null} OR (c.id=${key?.first ?? null} AND e.id IS NOT NULL))
        AND c.id>=coalesce(${key?.first ?? null}::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
      ORDER BY c.id,e.id LIMIT 5000
    ), boundary AS (
      SELECT charge AS first,entry AS second FROM slice ORDER BY charge DESC,entry DESC LIMIT 1
    )
    SELECT CASE WHEN petition_id=ANY(${s.ids}::uuid[]) THEN petition_id END AS target,
      kind,SUM(usd_minor_units)::text AS cents,first,second
    FROM slice CROSS JOIN boundary GROUP BY target,kind,first,second
  `)
  const next = add(
    s,
    rows.map(row => ({
      target: row.target,
      first: row.first,
      second: row.second,
      cents: row.cents,
      kind: row.kind ? kinds[row.kind] : null,
    })),
  )
  if (next) await movements(tx, s, next)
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
  if (charity === null) await globalPledges(tx, scope)
  else await charityPledges(tx, scope)
  await movements(tx, scope)
  return {
    totals: serialize(scope.all),
    forPetition(id: string) {
      const bucket = selected.get(id)
      if (!bucket) throw new Error('Petition outside report page')
      return serialize(bucket)
    },
  }
}
