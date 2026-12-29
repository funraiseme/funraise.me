import sql from 'sql-template-strings'
import { beginTransaction, type TransactionQuery } from '../../data-stores/psql/index.mts'

// Keep the closure and a financial write from crossing. Re-read the tombstone
// after waiting so the query sees any deletion committed by the previous holder.
export async function guardOwner(tx: TransactionQuery, owner: string) {
  // lock-reason: prevents: deletion while creating a financial obligation; writer: closeAccount.
  const held = await tx(sql`/* holdMemberForPledge */
    SELECT id FROM users WHERE id = ${owner} FOR SHARE
  `)
  if (!held.rowCount) return false
  const closed = await tx(sql`/* checkOwnerClosure */
    SELECT user_id FROM account_closures WHERE user_id = ${owner}
  `)
  return !closed.rowCount
}

const batchSize = 500

// Keep the transaction finite even if concurrent activity keeps filling the inbox.
// A missed bound rolls the entire request back rather than reporting partial removal.
async function drain(
  batch: () => Promise<{ rowCount: number | null }>,
  remaining = 200,
): Promise<void> {
  if (remaining === 0) throw new Error('Account cleanup exceeded its transaction limit')
  if ((await batch()).rowCount === batchSize) await drain(batch, remaining - 1)
}

function removeNotifications(tx: TransactionQuery, userId: string, includeActivity: boolean) {
  return drain(() =>
    tx(sql`/* clearOwnInbox */
    WITH candidates AS (
      SELECT id FROM user_notifications WHERE user_id = ${userId}
        OR (${includeActivity} AND actor_user_id = ${userId}) ORDER BY id LIMIT ${batchSize}
    )
    DELETE FROM user_notifications n USING candidates c WHERE n.id = c.id
  `),
  )
}

export async function clearInbox(userId: string) {
  await using tx = await beginTransaction()
  await removeNotifications(tx, userId, false)
  await tx.commit()
}

async function removePrivateData(tx: TransactionQuery, userId: string) {
  await drain(() =>
    tx(sql`/* forgetCredentials */
    WITH candidates AS (
      SELECT owner_user_id, card_id, provider, vault_token FROM payment_methods
      WHERE owner_user_id = ${userId} AND vault_token <> 'closed'
      ORDER BY card_id LIMIT ${batchSize}
    ), pending AS (
      INSERT INTO vault_removals (vault_token)
      SELECT vault_token FROM candidates WHERE provider = 'braintree_sandbox'
    ), reminders AS (
      DELETE FROM card_reminders r USING candidates c
      WHERE r.owner_user_id = c.owner_user_id AND r.card_id = c.card_id
    )
    UPDATE payment_methods m SET vault_token = 'closed' FROM candidates c
    WHERE m.owner_user_id = c.owner_user_id AND m.card_id = c.card_id
  `),
  )
  await drain(() =>
    tx(sql`/* removeConnections */
    WITH candidates AS (
      SELECT follower_user_id, followed_user_id FROM user_follows
      WHERE follower_user_id = ${userId} OR followed_user_id = ${userId}
      ORDER BY follower_user_id, followed_user_id LIMIT ${batchSize}
    )
    DELETE FROM user_follows f USING candidates c
    WHERE f.follower_user_id = c.follower_user_id AND f.followed_user_id = c.followed_user_id
  `),
  )
  return removeNotifications(tx, userId, true)
}

export async function closeAccount(userId: string) {
  await using tx = await beginTransaction()
  // lock-reason: prevents: accepting a new pledge during deletion; writer: pledgeCard or attachCard.
  const held = await tx(sql`/* closeMember */
    SELECT id FROM users WHERE id = ${userId} AND role = 'member' FOR NO KEY UPDATE
  `)
  if (!held.rowCount) return false
  const marked = await tx(sql`/* markClosed */
    INSERT INTO account_closures (user_id)
    SELECT user_id FROM user_emails WHERE user_id = ${userId}
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = ${userId})
      AND NOT EXISTS (
        SELECT 1 FROM card_pledges p
        LEFT JOIN payment_charges c USING (owner_user_id, petition_id, charity_id)
        LEFT JOIN payment_methods m ON m.owner_user_id=p.owner_user_id AND m.card_id=p.card_id
        LEFT JOIN payment_notification_deliveries n ON n.charge_id = c.id
        LEFT JOIN petition_completions done ON done.petition_id = p.petition_id
        LEFT JOIN petition_deadlines d ON d.petition_id = p.petition_id
        WHERE p.owner_user_id = ${userId} AND (
          c.state IN ('ready','submitted','uncertain') OR (n.charge_id IS NOT NULL AND n.sent_at IS NULL AND m.provider <> 'preview')
          OR (c.id IS NULL AND (done.petition_id IS NOT NULL OR d.expires_at IS NULL OR d.expires_at > statement_timestamp()))
        )
      )
    ON CONFLICT (user_id) DO NOTHING
  `)
  if (!marked.rowCount) return false
  // Preserve authorship and settlement provider classification, never a usable credential.
  await removePrivateData(tx, userId)
  const removed = await tx(sql`/* removeMemberDetails */
    WITH anonymized AS (
      UPDATE user_profiles SET name = 'Deleted member' WHERE user_id = ${userId}
    ), defaults AS (
      DELETE FROM user_active_cards WHERE user_id = ${userId}
    )
    DELETE FROM user_emails WHERE user_id = ${userId}
  `)
  if (!removed.rowCount) throw new Error('Account details changed')
  await tx.commit()
  return true
}
