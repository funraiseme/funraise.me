import type { Database } from 'bun:sqlite'

export function publicAccounting(db: Database) {
  const totals = db.query<{ credited: bigint; reserved: bigint }, []>(`
    SELECT COALESCE((SELECT SUM(usd_cents) FROM deposits), 0) AS credited,
           COALESCE((SELECT SUM(usd_cents) FROM credit_pledges), 0) AS reserved
  `).safeIntegers(true).get()
  if (!totals) throw new Error('Accounting unavailable')
  return {
    currency: 'USD',
    creditedCents: totals.credited.toString(),
    availableCents: (totals.credited - totals.reserved).toString(),
    reservedCents: totals.reserved.toString(),
  }
}

export function petitionAccounting(db: Database, petitionId: string) {
  const row = db.query<{ charity_id: string; reserved: bigint }, [string]>(`
    SELECT petitions.charity_id, COALESCE(SUM(credit_pledges.usd_cents), 0) AS reserved
    FROM petitions LEFT JOIN credit_pledges ON credit_pledges.petition_id = petitions.id
    WHERE petitions.id = ? GROUP BY petitions.id, petitions.charity_id
  `).safeIntegers(true).get(petitionId)
  return row && { charityId: row.charity_id, currency: 'USD', reservedCents: row.reserved.toString() }
}
