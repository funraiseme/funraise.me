import type { TransactionQuery } from '@vouchington/postgres'
import sql from 'sql-template-strings'

export class PetitionNotFound extends Error {}

export async function lockPetition(query: TransactionQuery, petitionId: string) {
  // lock-reason: Approval and pledge changes write different tables. Serialize them
  // before checking completion so collection cannot miss a concurrently accepted pledge.
  const result = await query(sql`/* lockPetition */
    SELECT id FROM posts WHERE id = ${petitionId} AND type = 'petition'
    FOR NO KEY UPDATE NOWAIT
  `)
  if (!result.rowCount) throw new PetitionNotFound('Petition unavailable')
}
