import sql from 'sql-template-strings'
import { beginTransaction } from '../../data-stores/psql/index.mts'

type Request = {
  operation?: 'bootstrap' | 'grant' | 'revoke'
  operator: string
  member: string
  email: string
  apply: boolean
}

// An operator with database access can initialize a newly migrated installation.
// The normal account-management API deliberately cannot assign admin privileges.
export async function bootstrapAdmin({
  operator,
  member,
  email,
  apply,
  operation = 'bootstrap',
}: Request) {
  await using tx = await beginTransaction()
  const first = operation === 'bootstrap'
  const removing = operation === 'revoke'
  if (!first) {
    // Order both accounts by ID and keep the authorizing role active through commit.
    // lock-reason: prevents: reciprocal revocations removing both administrators; writer: bootstrapAdmin.
    const pair = await tx(sql`/* authorizeAdministratorChange */
      SELECT id FROM users WHERE id IN (${operator}, ${member})
      ORDER BY id LIMIT 2 FOR NO KEY UPDATE NOWAIT
    `)
    if (pair.rowCount !== 2) return false
  }
  const changed = await tx(sql`/* bootstrapFirstAdministrator */
    UPDATE users SET role = ${removing ? 'member' : 'admin'}
    WHERE id = ${member} AND role = ${removing ? 'admin' : 'member'}
      AND EXISTS (SELECT 1 FROM user_emails WHERE user_id = ${member} AND address = ${email})
  `)
  if (!changed.rowCount) return false
  // Recheck after the role update has acquired the same user row that closure
  // guards. The partial unique index arbitrates concurrent *different* candidates.
  const recorded = await tx(sql`/* recordFirstAdministrator */
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT ${`${operation}_admin`}, ${operator}::uuid, e.user_id
    FROM user_emails e JOIN user_profiles p USING (user_id)
    WHERE e.user_id = ${member} AND e.address = ${email}
      AND CASE WHEN ${first} THEN
        NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND id <> e.user_id)
      ELSE EXISTS (
        SELECT 1 FROM users u JOIN user_profiles profile ON profile.user_id = u.id
        JOIN user_emails addr ON addr.user_id = u.id
        WHERE u.id = ${operator} AND u.role = 'admin'
          AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = u.id)
          AND NOT EXISTS (SELECT 1 FROM account_closures WHERE user_id = u.id)
      ) END
      AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = e.user_id)
      AND NOT EXISTS (SELECT 1 FROM account_closures a WHERE a.user_id = e.user_id)
    ON CONFLICT (decision) WHERE decision = 'bootstrap_admin'::admin_decisions DO NOTHING
  `)
  if (recorded.rowCount && apply) await tx.commit()
  return Boolean(recorded.rowCount)
}
