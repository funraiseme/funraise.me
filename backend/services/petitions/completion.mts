import sql from 'sql-template-strings'
import { lockPetition } from './lock.mts'
import { psql } from '../../data-stores/psql/index.mts'

export async function setCompletionPermission(
  adminId: string,
  role: 'staff' | 'moderator',
  enabled: boolean,
) {
  const result = await psql.write(sql`/* setCompletionPermission */
    UPDATE completion_permissions SET is_enabled = ${enabled}, updated_by_id = ${adminId}
    WHERE role = ${role} AND role IN ('staff', 'moderator')
      AND EXISTS (SELECT 1 FROM users WHERE id = ${adminId} AND role = 'admin')
  `)
  if (!result.rowCount) throw new Error('Permission change denied')
}

export async function approveCompletion(actorId: string, petitionId: string, evidence: string) {
  if (!evidence.trim()) throw new Error('Missing evidence')
  await using transaction = await psql.beginTransaction()
  await lockPetition(transaction, petitionId)
  const result = await transaction(sql`/* approveCompletion */
    INSERT INTO completions (petition_id, approved_by_id, evidence)
    SELECT posts.id, users.id, ${evidence}
    FROM users
    JOIN completion_permissions USING (role)
    JOIN posts ON posts.id = ${petitionId} AND posts.type = 'petition'
    WHERE users.id = ${actorId} AND is_enabled
    ON CONFLICT (petition_id) DO NOTHING
  `)
  if (!result.rowCount) throw new Error('Completion denied or already approved')
  await transaction.commit()
}

export async function requestCollection(adminId: string, petitionId: string) {
  const result = await psql.write(sql`/* requestCollection */
    INSERT INTO collection_outbox (petition_id, requested_by_id)
    SELECT petition_id, ${adminId} FROM completions WHERE petition_id = ${petitionId}
      AND EXISTS (SELECT 1 FROM users WHERE id = ${adminId} AND role = 'admin')
    ON CONFLICT (petition_id) DO NOTHING
  `)
  if (!result.rowCount) throw new Error('Collection denied or already requested')
}
