import sql from 'sql-template-strings'
import { beginTransaction, type TransactionQuery } from '../../data-stores/psql/index.mts'
import { creatorBreakdown } from './creator-breakdown.mts'

type Row = {
  petition: string
  owner: string | null
  charity: string | null
  month: string | null
  recipient: string | null
  pledged: string | null
  settled: string | null
  approved: boolean
  first: boolean
}
type Totals = {
  petitions: number
  fulfilled: number
  supporters: number
  breakdown: ReturnType<typeof creatorBreakdown>
}

// A supporter contributes to the headcount on their first visible pledge only.
// Reuse the same visibility test for earlier pledges, even across page boundaries.
async function accumulate(
  tx: TransactionQuery,
  author: string,
  totals: Totals,
  after?: Row,
): Promise<void> {
  const { rows } = await tx<Row>(sql`/* creatorResults */
    WITH visible AS NOT MATERIALIZED (
      SELECT p.id
      FROM posts p JOIN post_details d ON d.post_id=p.id
      JOIN topics t ON t.id=d.topic_id
      WHERE p.author_user_id=${author} AND p.type='petition'
        AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id=p.id)
        AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id=p.author_user_id)
        AND NOT EXISTS (SELECT 1 FROM account_closures WHERE user_id=p.author_user_id)
        AND (t.type<>'person' OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id=t.id))
        AND (t.type<>'charity' OR EXISTS (SELECT 1 FROM verified_charities WHERE charity_id=t.id))
    ), batch AS (
      SELECT v.id, b.owner_user_id, b.charity_id, b.usd_minor_units, b.pledged_at
      FROM visible v
      LEFT JOIN LATERAL (
        SELECT owner_user_id, charity_id, usd_minor_units, pledged_at FROM card_pledges
        WHERE petition_id=v.id AND (owner_user_id,charity_id) > (
          CASE WHEN v.id=${after?.petition ?? null} THEN ${after?.owner ?? null}::uuid ELSE '00000000-0000-0000-0000-000000000000'::uuid END,
          CASE WHEN v.id=${after?.petition ?? null} THEN ${after?.charity ?? null}::uuid ELSE '00000000-0000-0000-0000-000000000000'::uuid END
        )
        ORDER BY owner_user_id, charity_id LIMIT 5000
      ) b ON true
      WHERE v.id>=coalesce(${after?.petition ?? null}::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
        AND (v.id IS DISTINCT FROM ${after?.petition ?? null}::uuid OR b.owner_user_id IS NOT NULL)
      ORDER BY v.id,b.owner_user_id,b.charity_id LIMIT 5000
    )
    SELECT b.id AS petition, b.owner_user_id AS owner,b.charity_id AS charity,
      b.usd_minor_units::text AS pledged, recipient.name AS recipient,
      to_char(b.pledged_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
      (SELECT e.usd_minor_units::text
       FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id AND e.kind='settlement'
       WHERE c.petition_id=b.id AND c.owner_user_id=b.owner_user_id AND c.charity_id=b.charity_id
         AND c.state<>'replaced' LIMIT 1) AS settled,
      EXISTS (SELECT 1 FROM petition_completions WHERE petition_id=b.id) AS approved,
      b.owner_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM card_pledges prior JOIN visible v ON v.id=prior.petition_id
        WHERE prior.owner_user_id=b.owner_user_id
          AND (prior.petition_id,prior.charity_id)<(b.id,b.charity_id)
      ) AS first
    FROM batch b LEFT JOIN topics recipient ON recipient.id=b.charity_id
    ORDER BY b.id,b.owner_user_id,b.charity_id LIMIT 5000
  `)
  let prior = after?.petition
  for (const row of rows) {
    if (row.petition !== prior) {
      totals.petitions++
      if (row.approved) totals.fulfilled++
      prior = row.petition
    }
    if (row.first) totals.supporters++
    totals.breakdown.record(row)
  }
  if (rows.length === 5000) await accumulate(tx, author, totals, rows.at(-1))
}

export async function creatorResults(author: string, charityCursor?: string) {
  await using tx = await beginTransaction()
  await tx(sql`/* creatorSnapshot */ SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`)
  const totals: Totals = {
    petitions: 0,
    fulfilled: 0,
    supporters: 0,
    breakdown: creatorBreakdown(charityCursor),
  }
  await accumulate(tx, author, totals)
  await tx.commit()
  return {
    petitions: totals.petitions,
    fulfilled: totals.fulfilled,
    supporters: totals.supporters,
    ...totals.breakdown.results(),
  }
}
