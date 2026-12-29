import { collectionTrace } from '../tracing.mts'
import sql from 'sql-template-strings'
import { lockPetition } from './lock.mts'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'

export class CompletionConflict extends Error {}

export async function setCompletionPermission(
  adminId: string,
  role: 'staff' | 'moderator',
  enabled: boolean,
) {
  const result = await write(sql`/* setCompletionPermission */
    WITH changed AS (
      UPDATE completion_permissions SET is_enabled = ${enabled}, updated_by_id = ${adminId}
      WHERE role = ${role} AND role IN ('staff', 'moderator')
        AND EXISTS (SELECT 1 FROM users WHERE id = ${adminId} AND role = 'admin')
      RETURNING role
    )
    INSERT INTO admin_decision_events (decision, operator_key, permission_role)
    SELECT ${enabled ? 'enable_completion' : 'disable_completion'}, ${adminId}::uuid, role FROM changed
  `)
  if (!result.rowCount) throw new Error('Permission change denied')
}

export async function approveCompletion(actorId: string, petitionId: string, evidence: string) {
  if (!evidence.trim()) throw new Error('Missing evidence')
  await using transaction = await beginTransaction()
  await lockPetition(transaction, petitionId)
  const result = await transaction(sql`/* approveCompletion */
    WITH changed AS (
      INSERT INTO petition_completions (petition_id, approved_by_id, evidence, approved_at)
      SELECT posts.id, users.id, ${evidence}, statement_timestamp()
      FROM users
      JOIN completion_permissions USING (role)
      JOIN posts ON posts.id = ${petitionId} AND posts.type = 'petition'
      WHERE users.id = ${actorId} AND is_enabled
        AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = posts.id)
        AND NOT EXISTS (
          SELECT 1 FROM petition_deadlines WHERE petition_id = posts.id AND expires_at <= statement_timestamp()
        )
      ORDER BY posts.id
      ON CONFLICT (petition_id) DO NOTHING
      RETURNING petition_id
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'approve_completion', ${actorId}::uuid, petition_id FROM changed
  `)
  if (!result.rowCount) throw new CompletionConflict('Completion denied or already approved')
  await transaction.commit()
}

export async function requestCollection(adminId: string, petitionId: string) {
  await using transaction = await beginTransaction()
  await lockPetition(transaction, petitionId)
  const result = await transaction(sql`/* requestCollection */
    WITH changed AS (
      INSERT INTO collection_requests (petition_id, requested_by_id)
      SELECT petition_id, ${adminId} FROM petition_completions WHERE petition_id = ${petitionId}
        AND EXISTS (SELECT 1 FROM users WHERE id = ${adminId} AND role = 'admin')
        AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = ${petitionId})
        AND NOT EXISTS (
          SELECT 1 FROM fulfillment_submissions
          WHERE petition_id = ${petitionId} AND kind = 'challenge' AND resolution IS NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM petition_charities pc LEFT JOIN verified_charities vc USING (charity_id)
          WHERE pc.petition_id = ${petitionId} AND vc.charity_id IS NULL
        )
      ON CONFLICT (petition_id) DO NOTHING
      RETURNING petition_id
    ), traced AS (
      INSERT INTO collection_traces (petition_id, trace_parent)
      SELECT petition_id, context.parent FROM changed
      CROSS JOIN (SELECT ${collectionTrace()}::text AS parent) AS context
      WHERE context.parent IS NOT NULL
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'request_collection', ${adminId}::uuid, petition_id FROM changed
  `)
  if (!result.rowCount) throw new CompletionConflict('Collection denied or already requested')
  await transaction.commit()
}
