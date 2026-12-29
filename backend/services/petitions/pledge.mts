import { guardOwner } from '../accounts/closure.mts'
import sql from 'sql-template-strings'
import { lockPetition, lockForNewPledge } from './lock.mts'
import { beginTransaction } from '../../data-stores/psql/index.mts'

export class PledgeUnavailableError extends Error {}

export async function pledgeCard(
  ownerId: string,
  cardId: string,
  petitionId: string,
  charityId: string,
  usdCents: number,
) {
  if (!Number.isSafeInteger(usdCents) || usdCents <= 0) throw new Error('Invalid USD cents')
  await using transaction = await beginTransaction()
  if (!(await guardOwner(transaction, ownerId)))
    throw new PledgeUnavailableError('Account unavailable')
  await lockForNewPledge(transaction, petitionId)
  const result = await transaction(sql`/* pledgeCard */
    INSERT INTO card_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units)
    SELECT cards.owner_user_id, cards.id, beneficiaries.petition_id, beneficiaries.charity_id, ${usdCents}
    FROM saved_cards AS cards
    CROSS JOIN petition_charities AS beneficiaries
    WHERE cards.owner_user_id = ${ownerId} AND cards.id = ${cardId}
      AND beneficiaries.petition_id = ${petitionId} AND beneficiaries.charity_id = ${charityId}
      AND EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = beneficiaries.charity_id)
      AND NOT EXISTS (
        SELECT 1 FROM petition_deadlines
        WHERE petition_id = beneficiaries.petition_id AND expires_at <= statement_timestamp()
      )
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = beneficiaries.petition_id)
      AND NOT EXISTS (
        SELECT 1 FROM petition_completions WHERE petition_id = beneficiaries.petition_id
      )
    ON CONFLICT (owner_user_id, petition_id, charity_id) DO NOTHING
  `)
  if (!result.rowCount) throw new PledgeUnavailableError('Pledge unavailable')
  await transaction.commit()
}

export async function revokePledge(ownerId: string, petitionId: string, charityId: string) {
  await using transaction = await beginTransaction()
  await lockPetition(transaction, petitionId)
  const result = await transaction(sql`/* revokePledge */
    WITH withdrawn AS (
      DELETE FROM card_pledges
      WHERE owner_user_id = ${ownerId} AND petition_id = ${petitionId} AND charity_id = ${charityId}
        AND NOT EXISTS (SELECT 1 FROM petition_completions WHERE petition_id = ${petitionId})
      RETURNING owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at
    )
    INSERT INTO revoked_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at)
    SELECT owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at FROM withdrawn
  `)
  if (!result.rowCount) throw new PledgeUnavailableError('Cannot revoke pledge')
  await transaction.commit()
}
