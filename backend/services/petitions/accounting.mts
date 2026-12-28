import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'

export async function publicAccounting() {
  const { rows } = await psql.read<{ pledged_cents: string }>(sql`/* publicAccounting */
    SELECT COALESCE(SUM(usd_cents), 0)::text AS pledged_cents FROM card_pledges
  `)
  return { currency: 'USD', pledgedCents: rows[0].pledged_cents }
}

type Beneficiary = {
  charity_id: string
  charity_name: string
  pledged_cents: string
  own_cents: string | null
  total_cents: string
}

async function readBeneficiaries(petitionId: string, ownerId: string | null) {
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
    ORDER BY v.charity_id
  `)
  return rows
}

function publicCharity(row: Beneficiary) {
  return { charityId: row.charity_id, charityName: row.charity_name, pledgedCents: row.pledged_cents }
}

export async function petitionAccounting(petitionId: string) {
  const rows = await readBeneficiaries(petitionId, null)
  if (!rows.length) return null
  return { currency: 'USD', pledgedCents: rows[0].total_cents, charities: rows.map(publicCharity) }
}

export async function previewAccounting(petitionId: string, ownerId: string | null) {
  const rows = await readBeneficiaries(petitionId, ownerId)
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
