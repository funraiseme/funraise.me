import { guardOwner } from '../accounts/closure.mts'
import sql from 'sql-template-strings'
import { beginTransaction } from '../../data-stores/psql/index.mts'
import { vaultCard } from './gateway.mts'

export async function attachCard(ownerId: string, nonce: string) {
  const { provider, token, remindAt } = await vaultCard(nonce)
  await using tx = await beginTransaction()
  if (!(await guardOwner(tx, ownerId))) {
    // Closure can commit while the gateway is vaulting the method.
    if (provider === 'braintree_sandbox') {
      await tx(sql`/* removeLateMethod */
        INSERT INTO vault_removals (vault_token) VALUES (${token})
      `)
      await tx.commit()
    }
    throw new Error('Account unavailable')
  }
  const result = await tx<{ card_id: string }>(sql`/* attachCard */
    WITH card AS (
      INSERT INTO saved_cards (owner_user_id) VALUES (${ownerId})
      RETURNING owner_user_id, id AS card_id
    ), method AS (
      INSERT INTO payment_methods (owner_user_id, card_id, provider, vault_token)
      SELECT owner_user_id, card_id, ${provider}, ${token} FROM card
      RETURNING owner_user_id, card_id
    ), reminder AS (
      INSERT INTO card_reminders (owner_user_id, card_id, remind_at)
      SELECT owner_user_id, card_id, ${remindAt} FROM method
      WHERE ${remindAt}::timestamptz IS NOT NULL
    )
    INSERT INTO user_active_cards (user_id, card_id)
    SELECT owner_user_id, card_id FROM method ORDER BY owner_user_id
    ON CONFLICT (user_id) DO UPDATE SET card_id = excluded.card_id
    RETURNING card_id
  `)
  await tx.commit()
  return result.rows[0].card_id
}
