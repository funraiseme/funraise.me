import sql from 'sql-template-strings'
import { beginTransaction } from '../../data-stores/psql/index.mts'

type Request = { operator: string; member: string; email: string; apply: boolean }

// An operator with database access can initialize a newly migrated installation.
// The normal account-management API deliberately cannot assign admin privileges.
export async function bootstrapAdmin({ operator, member, email, apply }: Request) {
  await using tx = await beginTransaction()
  const changed = await tx(sql`/* bootstrapFirstAdministrator */
    UPDATE users SET role = 'admin'
    WHERE id = ${member} AND role = 'member'
      AND EXISTS (SELECT 1 FROM user_emails WHERE user_id = ${member} AND address = ${email})
  `)
  if (!changed.rowCount) return false
  // Recheck after the role update has acquired the same user row that closure
  // guards. The partial unique index arbitrates concurrent *different* candidates.
  const recorded = await tx(sql`/* recordFirstAdministrator */
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'bootstrap_admin', ${operator}::uuid, e.user_id
    FROM user_emails e JOIN user_profiles p USING (user_id)
    WHERE e.user_id = ${member} AND e.address = ${email}
      AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND id <> e.user_id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = e.user_id)
      AND NOT EXISTS (SELECT 1 FROM account_closures a WHERE a.user_id = e.user_id)
    ON CONFLICT (decision) WHERE decision = 'bootstrap_admin'::admin_decisions DO NOTHING
  `)
  if (recorded.rowCount && apply) await tx.commit()
  return Boolean(recorded.rowCount)
}
