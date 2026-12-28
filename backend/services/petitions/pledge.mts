import sql from 'sql-template-strings'
import { lockPetition } from './lock.mts'
import { psql } from '../../data-stores/psql/index.mts'

export class PledgeUnavailableError extends Error {}

export async function pledgeCard(
  ownerId: string,
  cardId: string,
  petitionId: string,
  charityId: string,
  usdCents: number,
) {
  if (!Number.isSafeInteger(usdCents) || usdCents <= 0) throw new Error('Invalid USD cents')
  await using transaction = await psql.beginTransaction()
  await lockPetition(transaction, petitionId)
  const result = await transaction(sql`/* pledgeCard */
    INSERT INTO card_pledges (owner_id, card_id, petition_id, charity_id, usd_cents)
    SELECT cards.owner_id, cards.card_id, beneficiaries.petition_id, beneficiaries.charity_id, ${usdCents}
    FROM saved_cards AS cards
    CROSS JOIN petition_charities AS beneficiaries
    WHERE cards.owner_id = ${ownerId} AND cards.card_id = ${cardId}
      AND beneficiaries.petition_id = ${petitionId} AND beneficiaries.charity_id = ${charityId}
      AND NOT EXISTS (
        SELECT 1 FROM completions WHERE petition_id = beneficiaries.petition_id
      )
    ON CONFLICT (owner_id, petition_id, charity_id) DO NOTHING
  `)
  if (!result.rowCount) throw new PledgeUnavailableError('Pledge unavailable')
  await transaction.commit()
}
