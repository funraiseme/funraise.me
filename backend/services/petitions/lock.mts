import type { TransactionQuery } from '../../data-stores/psql/index.mts'
import sql from 'sql-template-strings'

export class PetitionNotFound extends Error {}

export async function lockPetition(query: TransactionQuery, petitionId: string) {
  // lock-reason: prevents: a pledge or challenge racing collection; writer: petition approval or collection.
  // Lock their shared petition before each decision, then check its current state.
  const result = await query(sql`/* lockPetition */
    SELECT id FROM posts WHERE id = ${petitionId} AND type = 'petition'
    FOR NO KEY UPDATE NOWAIT
  `)
  if (!result.rowCount) throw new PetitionNotFound('Petition unavailable')
}

export async function lockForNewPledge(query: TransactionQuery, petitionId: string) {
  // lock-reason: prevents: approval or cancellation racing a new pledge; writer: petition lifecycle changes.
  // Independent donors can share this lock. The pledge primary key arbitrates duplicate submissions.
  const result = await query(sql`/* lockForNewPledge */
    SELECT id FROM posts WHERE id = ${petitionId} AND type = 'petition'
    FOR SHARE NOWAIT
  `)
  if (!result.rowCount) throw new PetitionNotFound('Petition unavailable')
}
