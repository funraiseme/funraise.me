import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { vaultCard } from './gateway.mts'

export async function attachCard(ownerId: string, nonce: string) {
  const { provider, token } = await vaultCard(nonce)
  const result = await write<{ card_id: string }>(sql`/* attachCard */
    WITH card AS (
      INSERT INTO saved_cards (owner_user_id) VALUES (${ownerId})
      RETURNING owner_user_id, id AS card_id
    ), method AS (
      INSERT INTO payment_methods (owner_user_id, card_id, provider, vault_token)
      SELECT owner_user_id, card_id, ${provider}, ${token} FROM card
      RETURNING owner_user_id, card_id
    )
    INSERT INTO user_active_cards (user_id, card_id)
    SELECT owner_user_id, card_id FROM method ORDER BY owner_user_id
    ON CONFLICT (user_id) DO UPDATE SET card_id = excluded.card_id
    RETURNING card_id
  `)
  return result.rows[0].card_id
}
