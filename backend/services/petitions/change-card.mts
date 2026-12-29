import sql from 'sql-template-strings'
import { beginTransaction } from '../../data-stores/psql/index.mts'
import { lockPetition } from './lock.mts'
import { PledgeUnavailableError } from './pledge.mts'

type Selection = {
  petitionId: string
  charityId: string
  cardId: string
  revision: string
}

export async function changePledgeCard(ownerId: string, selection: Selection) {
  const { petitionId, charityId, cardId, revision } = selection
  await using tx = await beginTransaction()
  await lockPetition(tx, petitionId)
  // Check the exact promise and default card that appeared together at confirmation.
  // A cancellation followed by a new pledge can reuse the same composite key.
  const changed = await tx(sql`/* changePledgeCard */
    WITH switched AS (
      UPDATE card_pledges p
      SET card_id = a.card_id
      FROM user_active_cards a
      WHERE p.owner_user_id = ${ownerId} AND p.petition_id = ${petitionId} AND p.charity_id = ${charityId}
        AND a.user_id = p.owner_user_id AND a.card_id = ${cardId} AND p.card_id <> a.card_id
        AND (extract(epoch FROM GREATEST(p.pledged_at, (SELECT changed_at FROM pledge_card_changes
          WHERE owner_user_id=p.owner_user_id AND petition_id=p.petition_id AND charity_id=p.charity_id))) * 1000000)::bigint = ${revision}::bigint
        AND EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = p.charity_id)
        AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.petition_id)
        AND NOT EXISTS (SELECT 1 FROM petition_completions WHERE petition_id = p.petition_id)
        AND NOT EXISTS (SELECT 1 FROM petition_deadlines WHERE petition_id = p.petition_id AND expires_at <= statement_timestamp())
      RETURNING p.owner_user_id, p.petition_id, p.charity_id
    )
    INSERT INTO pledge_card_changes (owner_user_id, petition_id, charity_id)
    SELECT owner_user_id, petition_id, charity_id FROM switched
    ON CONFLICT (owner_user_id, petition_id, charity_id) DO UPDATE SET changed_at = excluded.changed_at
  `)
  if (!changed.rowCount) throw new PledgeUnavailableError('Card change unavailable')
  await tx.commit()
}
