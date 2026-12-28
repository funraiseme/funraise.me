import type { TransactionQuery } from '@vouchington/postgres'
import sql from 'sql-template-strings'

export class PetitionNotFound extends Error {}

export async function lockPetition(query: TransactionQuery, petitionId: string) {
  // lock-reason: Pledges, approvals, challenges and collection write different tables.
  // Lock their shared petition before each decision, then check its current state.
  const result = await query(sql`/* lockPetition */
    SELECT id FROM posts WHERE id = ${petitionId} AND type = 'petition'
    FOR NO KEY UPDATE NOWAIT
  `)
  if (!result.rowCount) throw new PetitionNotFound('Petition unavailable')
}
