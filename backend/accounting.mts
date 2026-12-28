import type { Database } from 'bun:sqlite'

export function publicAccounting(db: Database) {
  const totals = db.query<{ pledged: bigint }, []>(`
    SELECT COALESCE(SUM(usd_cents), 0) AS pledged FROM card_pledges
  `).safeIntegers(true).get()
  if (!totals) throw new Error('Accounting unavailable')
  return { currency: 'USD', pledgedCents: totals.pledged.toString() }
}

export function petitionAccounting(db: Database, petitionId: string) {
  const row = db.query<{ charity_id: string; pledged: bigint }, [string]>(`
    SELECT petitions.charity_id, COALESCE(SUM(card_pledges.usd_cents), 0) AS pledged
    FROM petitions LEFT JOIN card_pledges ON card_pledges.petition_id = petitions.id
    WHERE petitions.id = ? GROUP BY petitions.id, petitions.charity_id
  `).safeIntegers(true).get(petitionId)
  return row && { charityId: row.charity_id, currency: 'USD', pledgedCents: row.pledged.toString() }
}
