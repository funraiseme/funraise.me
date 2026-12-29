import { expect } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../backend/data-stores/psql/index.mts'

export async function withLoadDonors(size: number, run: (donors: string[]) => Promise<void>) {
  const donors = Array.from({ length: size }, () => Bun.randomUUIDv7())
  const seeded = await write(sql`/* seedConcurrentDonors */
    INSERT INTO users (id, role) SELECT unnest(${donors}::uuid[]), 'member'
  `)
  expect(seeded.rowCount).toBe(donors.length)
  try {
    await run(donors)
  } finally {
    const removed = await write(sql`/* cleanConcurrentDonors */
      WITH cards AS (DELETE FROM saved_cards WHERE owner_user_id=ANY(${donors}::uuid[]))
      DELETE FROM users WHERE id=ANY(${donors}::uuid[])
    `)
    expect(removed.rowCount).toBe(donors.length)
  }
}
