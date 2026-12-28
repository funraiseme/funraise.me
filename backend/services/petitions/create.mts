import type { TransactionQuery } from '../../data-stores/psql/index.mts'
import sql from 'sql-template-strings'

type NewPetition = {
  id: string
  authorId: string
  title: string
  charityIds: readonly string[]
}

export async function createPetition(query: TransactionQuery, petition: NewPetition) {
  const { id, authorId, title, charityIds } = petition
  if (!charityIds.length || new Set(charityIds).size !== charityIds.length) {
    throw new Error('Select one or more distinct charities')
  }
  await query(sql`/* createPetition */
    WITH created AS (
      INSERT INTO posts (id, type, author_user_id, title, first_charity_id)
      VALUES (${id}, 'petition', ${authorId}, ${title}, ${charityIds[0]})
      RETURNING id
    )
    INSERT INTO petition_charities (petition_id, charity_id)
    SELECT created.id, beneficiaries.id
    FROM created CROSS JOIN unnest(${charityIds}::uuid[]) AS beneficiaries(id)
  `)
}
