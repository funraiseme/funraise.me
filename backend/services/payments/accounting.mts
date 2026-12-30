import sql from 'sql-template-strings'
import { beginTransaction, type TransactionQuery } from '../../data-stores/psql/index.mts'

type Charity = { charityId: string; charityName: string }

function amounts(charity: Charity) {
  return {
    ...charity,
    pledges: 0,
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
type Allocation = ReturnType<typeof amounts>
type Report = {
  byId: Map<string, Allocation>
  supporters: number
  pledges: number
  withdrawn: number
  settled: number
  pledgedCents: bigint
  withdrawnCents: bigint
}
function allocation(report: Report, id: string) {
  const row = report.byId.get(id)
  if (!row) throw new Error('Unknown petition beneficiary')
  return row
}

type PledgeRow = { owner: string; charity: string; cents: string; state: string | null }
async function pledges(
  tx: TransactionQuery,
  id: string,
  report: Report,
  after?: PledgeRow,
): Promise<void> {
  const { rows } = await tx<PledgeRow>(sql`/* publicPledgePage */
    SELECT p.owner_user_id AS owner,p.charity_id AS charity,p.usd_minor_units::text AS cents,
      CASE WHEN o.petition_id IS NOT NULL THEN coalesce(c.state,'ready') END AS state
    FROM card_pledges p
    LEFT JOIN collection_requests o USING(petition_id)
    LEFT JOIN payment_charges c ON c.owner_user_id=p.owner_user_id AND c.petition_id=p.petition_id
      AND c.charity_id=p.charity_id AND c.state<>'replaced'
    WHERE p.petition_id=${id}
      AND (${after?.owner ?? null}::uuid IS NULL OR (p.owner_user_id,p.charity_id)>(${after?.owner ?? null},${after?.charity ?? null}))
    ORDER BY p.owner_user_id,p.charity_id LIMIT 5000
  `)
  // The first donor on a page can also be the last donor on the previous page.
  let previous = after?.owner
  for (const row of rows) {
    if (previous !== row.owner) report.supporters++
    previous = row.owner
    const charity = allocation(report, row.charity)
    const cents = BigInt(row.cents)
    report.pledges++
    report.pledgedCents += cents
    charity.pledges++
    charity.pledgedCents += cents
    if (row.state === 'ready' || row.state === 'submitted') charity.pendingCents += cents
    if (row.state === 'uncertain') charity.uncertainCents += cents
    if (row.state === 'declined') charity.declinedCents += cents
  }
  if (rows.length === 5000) await pledges(tx, id, report, rows.at(-1))
}

async function withdrawals(
  tx: TransactionQuery,
  id: string,
  report: Report,
  after?: string,
): Promise<void> {
  const { rows } = await tx<{ id: string; cents: string }>(sql`/* publicWithdrawalsPage */
    SELECT id,usd_minor_units::text AS cents FROM revoked_pledges
    WHERE petition_id=${id} AND (${after ?? null}::uuid IS NULL OR id>${after ?? null})
    ORDER BY id LIMIT 5000
  `)
  report.withdrawn += rows.length
  for (const row of rows) report.withdrawnCents += BigInt(row.cents)
  if (rows.length === 5000) await withdrawals(tx, id, report, rows.at(-1)?.id)
}

const fields = {
  settlement: 'settledCents',
  fee: 'feesCents',
  refund: 'refundsCents',
  dispute: 'disputesCents',
  payout: 'payoutsCents',
} as const
type Movement = {
  charge: string
  entry: string
  charity: string
  kind: keyof typeof fields
  cents: string
}
async function movements(
  tx: TransactionQuery,
  id: string,
  report: Report,
  after?: Movement,
): Promise<void> {
  const { rows } = await tx<Movement>(sql`/* publicMovementPage */
    SELECT c.id AS charge,e.id AS entry,c.charity_id AS charity,e.kind,e.usd_minor_units::text AS cents
    FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
    WHERE c.petition_id=${id} AND (${after?.charge ?? null}::uuid IS NULL OR c.id>=${after?.charge ?? null}
      AND (c.id,e.id)>(${after?.charge ?? null},${after?.entry ?? null}))
    ORDER BY c.id,e.id LIMIT 5000
  `)
  for (const row of rows) {
    allocation(report, row.charity)[fields[row.kind]] += BigInt(row.cents)
    if (row.kind === 'settlement') report.settled++
  }
  if (rows.length === 5000) await movements(tx, id, report, rows.at(-1))
}

function publicAmounts(a: Allocation) {
  const balance = a.settledCents - a.feesCents - a.refundsCents - a.disputesCents - a.payoutsCents
  return {
    charityId: a.charityId,
    charityName: a.charityName,
    pledges: a.pledges,
    pledgedCents: String(a.pledgedCents),
    pendingCents: String(a.pendingCents),
    declinedCents: String(a.declinedCents),
    uncertainCents: String(a.uncertainCents),
    settledCents: String(a.settledCents),
    feesCents: String(a.feesCents),
    refundsCents: String(a.refundsCents),
    disputesCents: String(a.disputesCents),
    payoutsCents: String(a.payoutsCents),
    balanceCents: String(balance),
  }
}

// Read sequentially on the single snapshot connection, retaining only one page at a time.
async function activity(tx: TransactionQuery, petitionId: string, rows: Charity[]) {
  const report: Report = {
    byId: new Map(rows.map(row => [row.charityId, amounts(row)])),
    supporters: 0,
    pledges: 0,
    withdrawn: 0,
    settled: 0,
    pledgedCents: 0n,
    withdrawnCents: 0n,
  }
  await pledges(tx, petitionId, report)
  await withdrawals(tx, petitionId, report)
  return report
}

export async function paymentAccounting(petitionId: string) {
  await using tx = await beginTransaction()
  await tx(sql`/* accountingSnapshot */ SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`)
  const { rows } = await tx<Charity>(sql`/* paymentAccounting */
    SELECT pc.charity_id AS "charityId",t.name AS "charityName"
    FROM petition_charities pc JOIN topics t ON t.id=pc.charity_id
    WHERE pc.petition_id=${petitionId} ORDER BY pc.charity_id LIMIT 26
  `)
  if (rows.length > 25) throw new Error('Petition exceeds the beneficiary limit')
  if (!rows.length) return null
  const report = await activity(tx, petitionId, rows)
  await movements(tx, petitionId, report)
  const history = await tx<{
    sourceAt: Date
    recordedAt: Date
    mismatch: boolean | null
    stale: boolean
  }>(sql`/* publicStatementStatus */
    SELECT v.verified_at AS "sourceAt",e.occurred_at AS "recordedAt",e.has_mismatch AS mismatch,
      v.verified_at < now()-interval '24 hours' AS stale
    FROM verified_statements v JOIN statement_events e
      ON e.record_key=v.post_id AND e.verified_at=v.verified_at AND e.statement_sha256=v.statement_sha256
    WHERE v.post_id=${petitionId} ORDER BY e.id DESC LIMIT 1
  `)
  await tx.commit()
  return {
    currency: 'USD',
    pledgedCents: String(report.pledgedCents),
    charities: Array.from(report.byId.values(), publicAmounts),
    activity: {
      supporters: report.supporters,
      pledges: report.pledges,
      settled: report.settled,
      withdrawn: report.withdrawn,
      withdrawnCents: String(report.withdrawnCents),
    },
    reconciliation: history.rows[0] ?? null,
  }
}
