import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'

import { page, pageSize } from '../social/pagination.mts'

type LedgerTotals = {
  pledgedCents: string; settledCents: string; feesCents: string; refundsCents: string
  disputesCents: string; payoutsCents: string; balanceCents: string
}

export async function publicAccounting() {
  const { rows } = await psql.read<LedgerTotals>(sql`/* publicAccounting */
    SELECT (SELECT COALESCE(SUM(usd_cents), 0)::text FROM card_pledges) AS "pledgedCents",
      COALESCE(SUM(usd_cents) FILTER (WHERE kind = 'settlement'), 0)::text AS "settledCents",
      COALESCE(SUM(usd_cents) FILTER (WHERE kind = 'fee'), 0)::text AS "feesCents",
      COALESCE(SUM(usd_cents) FILTER (WHERE kind = 'refund'), 0)::text AS "refundsCents",
      COALESCE(SUM(usd_cents) FILTER (WHERE kind = 'dispute'), 0)::text AS "disputesCents",
      COALESCE(SUM(usd_cents) FILTER (WHERE kind = 'payout'), 0)::text AS "payoutsCents",
      COALESCE(SUM(CASE WHEN kind = 'settlement' THEN usd_cents ELSE -usd_cents END), 0)::text AS "balanceCents"
    FROM payment_entries
  `)
  return { currency: 'USD', ...rows[0] }
}

export async function ledgerIndex(cursor?: string) {
  const { rows } = await psql.read<{id: string; title: string | null; pledgedCents: string}>(sql`/* ledgerIndex */
    SELECT p.id, CASE WHEN h.post_id IS NULL THEN p.title END AS title,
      (SELECT COALESCE(SUM(c.usd_cents), 0)::text FROM card_pledges c WHERE c.petition_id = p.id) AS "pledgedCents"
    FROM posts p LEFT JOIN hidden_posts h ON h.post_id = p.id
    WHERE p.type = 'petition' AND (${cursor ?? null}::uuid IS NULL OR p.id < ${cursor ?? null})
      AND (h.post_id IS NULL OR EXISTS (SELECT 1 FROM card_pledges c WHERE c.petition_id = p.id))
    ORDER BY p.id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { petitions: items, nextCursor }
}

type Beneficiary = {
  charity_id: string
  charity_name: string
  pledged_cents: string
  own_cents: string | null
  total_cents: string
}

async function readBeneficiaries(petitionId: string, ownerId: string | null, includeHidden: boolean) {
  // The preview immediately reloads the chosen charity after a pledge, before replicas catch up.
  const { rows } = await psql.write<Beneficiary>(sql`/* readBeneficiaries */
    SELECT v.charity_id, v.charity_name, v.pledged_cents::text AS pledged_cents,
           personal.usd_cents::text AS own_cents,
           SUM(v.pledged_cents) OVER ()::text AS total_cents
    FROM view_petition_charities AS v
    LEFT JOIN card_pledges AS personal
      ON personal.petition_id = v.petition_id AND personal.charity_id = v.charity_id
      AND personal.owner_id = ${ownerId}
    WHERE v.petition_id = ${petitionId}
    AND (${includeHidden} OR NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = v.petition_id))
    ORDER BY v.charity_id
  `)
  return rows
}

function publicCharity(row: Beneficiary) {
  return { charityId: row.charity_id, charityName: row.charity_name, pledgedCents: row.pledged_cents }
}

export async function petitionAccounting(petitionId: string) {
  const rows = await readBeneficiaries(petitionId, null, true)
  if (!rows.length) return null
  return { currency: 'USD', pledgedCents: rows[0].total_cents, charities: rows.map(publicCharity) }
}

export async function previewAccounting(petitionId: string, ownerId: string | null) {
  const rows = await readBeneficiaries(petitionId, ownerId, false)
  if (!rows.length) return null
  return {
    currency: 'USD',
    pledgedCents: rows[0].total_cents,
    charities: rows.map(row => ({
      charityId: row.charity_id, charityName: row.charity_name,
      pledgedCents: row.pledged_cents, ownCents: row.own_cents,
    })),
  }
}
