import type { TransactionQuery } from '@vouchington/postgres'
import sql from 'sql-template-strings'

export async function lockPetition(query: TransactionQuery, petitionId: string) {
  // lock-reason: Approval and pledge insertion write different tables. Serialize them
  // before checking completion so collection cannot miss a concurrently accepted pledge.
  const result = await query(sql`/* lockPetition */
    SELECT id FROM posts WHERE id = ${petitionId} AND type = 'petition'
    FOR NO KEY UPDATE NOWAIT
  `)
  if (!result.rowCount) throw new Error('Petition unavailable')
}
