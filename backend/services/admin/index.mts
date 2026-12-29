import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

export async function staffPetitions(cursor: string | null | undefined) {
  const { rows } = await write<{
    id: string
    title: string
    evidence: string | null
    queued: boolean
    challenged: boolean
    unverifiedCharities: string[]
    expiresAt: Date | null
    expired: boolean
  }>(sql`/* staffPetitions */
    SELECT p.id, p.title, c.evidence, o.petition_id IS NOT NULL AS queued,
      deadline.expires_at AS "expiresAt",
      ARRAY(SELECT t.name FROM petition_charities pc JOIN topics t ON t.id=pc.charity_id
        LEFT JOIN verified_charities vc ON vc.charity_id=pc.charity_id
        WHERE pc.petition_id=p.id AND vc.charity_id IS NULL
        ORDER BY t.name, pc.charity_id LIMIT 25) AS "unverifiedCharities",
      c.petition_id IS NULL AND COALESCE(deadline.expires_at <= statement_timestamp(), false) AS expired,
      EXISTS (SELECT 1 FROM fulfillment_submissions s
        WHERE s.petition_id = p.id AND s.kind = 'challenge' AND s.resolution IS NULL) AS challenged
    FROM posts p LEFT JOIN petition_completions c ON c.petition_id = p.id
    LEFT JOIN petition_deadlines deadline ON deadline.petition_id = p.id
    LEFT JOIN collection_requests o ON o.petition_id = p.id
    WHERE p.type = 'petition' AND (${cursor ?? null}::uuid IS NULL OR p.id < ${cursor ?? null})
      AND NOT EXISTS (SELECT 1 FROM hidden_posts h WHERE h.post_id = p.id)
    ORDER BY p.id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { petitions: items, nextCursor }
}

export async function completionSettings() {
  const { rows } = await write<{
    permissions: Record<string, boolean>
  }>(sql`/* completionSettings */
    SELECT jsonb_object_agg(role, is_enabled) AS permissions FROM completion_permissions
  `)
  return rows[0]
}

export async function staffAccounts(cursor: string | null | undefined) {
  const { rows } = await write<{
    id: string
    name: string
    role: string
    suspended: boolean
  }>(sql`/* staffAccounts */
    SELECT u.id, p.name, u.role, s.user_id IS NOT NULL AS suspended
    FROM users u JOIN user_profiles p ON p.user_id = u.id
    LEFT JOIN user_suspensions s ON s.user_id = u.id
    WHERE (${cursor ?? null}::uuid IS NULL OR u.id < ${cursor ?? null})
    ORDER BY u.id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { users: items, nextCursor }
}

export async function setRole(admin: string, id: string, role: 'member' | 'moderator' | 'staff') {
  const { rowCount } = await write(sql`/* setStaffRole */
    WITH changed AS (
      UPDATE users SET role = ${role} WHERE id = ${id} AND role <> 'admin'
        AND EXISTS (SELECT 1 FROM users WHERE id = ${admin} AND role = 'admin')
      RETURNING id
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT ${`role_${role}`}, ${admin}::uuid, id FROM changed
  `)
  return rowCount === 1
}

export async function suspend(admin: string, id: string, enabled: boolean) {
  const result = enabled
    ? await write(sql`/* suspendUser */
    WITH changed AS (
        -- lock-reason: prevents: suspending a member during promotion; writer: bootstrapAdmin.
        INSERT INTO user_suspensions (user_id, administrator_user_id)
        SELECT id, ${admin} FROM users WHERE id = ${id} AND role <> 'admin'
          AND EXISTS (SELECT 1 FROM users WHERE id = ${admin} AND role = 'admin')
        FOR SHARE
        ON CONFLICT DO NOTHING
      RETURNING user_id
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'suspend', ${admin}::uuid, user_id FROM changed
  `)
    : await write(sql`/* unsuspendUser */
    WITH changed AS (
        DELETE FROM user_suspensions WHERE user_id = ${id}
          AND EXISTS (SELECT 1 FROM users WHERE id = ${admin} AND role = 'admin')
      RETURNING user_id
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'restore', ${admin}::uuid, user_id FROM changed
  `)
  return result.rowCount === 1
}
