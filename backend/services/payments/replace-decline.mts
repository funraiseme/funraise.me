import sql from 'sql-template-strings'
import { beginTransaction } from '../../data-stores/psql/index.mts'
import { guardOwner } from '../accounts/closure.mts'
import { lockForNewPledge } from '../petitions/lock.mts'
import { PledgeUnavailableError } from '../petitions/pledge.mts'
import { paymentProvider } from './gateway.mts'

type Authorization = {
  petitionId: string
  charityId: string
  declinedId: string
  cardId: string
  usdCents: number
}

export async function replaceDecline(owner: string, authorization: Authorization) {
  const { petitionId, charityId, declinedId, cardId, usdCents } = authorization
  await using tx = await beginTransaction()
  if (!(await guardOwner(tx, owner))) throw new PledgeUnavailableError('Account unavailable')
  await lockForNewPledge(tx, petitionId)
  // The declined order ID is the consent boundary. Two tabs confirming the same
  // decline cannot authorize a second attempt, even if the replacement declines.
  const prior = await tx<{ card_id: string }>(sql`/* supersedeDecline */
    UPDATE payment_charges c
    SET state = 'replaced'
    FROM card_pledges p
    JOIN payment_methods old_method USING (owner_user_id, card_id)
    JOIN user_active_cards a ON a.user_id = p.owner_user_id
    JOIN payment_methods m ON m.owner_user_id = a.user_id AND m.card_id = a.card_id
    WHERE c.id = ${declinedId} AND c.state = 'declined'
      AND c.owner_user_id = ${owner} AND c.petition_id = ${petitionId} AND c.charity_id = ${charityId}
      AND (p.owner_user_id, p.petition_id, p.charity_id) = (c.owner_user_id, c.petition_id, c.charity_id)
      AND p.usd_minor_units = ${usdCents} AND a.card_id = ${cardId} AND p.card_id <> a.card_id
      AND old_method.provider = m.provider AND m.provider = ${paymentProvider()}
      AND EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = c.charity_id)
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = c.petition_id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = c.owner_user_id)
      AND NOT EXISTS (SELECT 1 FROM payment_entries WHERE charge_id = c.id)
    RETURNING p.card_id
  `)
  if (!prior.rowCount) throw new PledgeUnavailableError('Decline unavailable')
  // A new order ID isolates stale provider results, notifications and queue
  // redeliveries. Only the current pledge's card changes, never its amount.
  const next = await tx(sql`/* authorizeReplacementCharge */
    WITH switched AS (
      UPDATE card_pledges SET card_id = ${cardId}
      WHERE owner_user_id = ${owner} AND petition_id = ${petitionId} AND charity_id = ${charityId}
      RETURNING owner_user_id, petition_id, charity_id
    ), consent AS (
      INSERT INTO pledge_card_changes (owner_user_id, petition_id, charity_id)
      SELECT owner_user_id, petition_id, charity_id FROM switched
      ORDER BY owner_user_id, petition_id, charity_id
      ON CONFLICT (owner_user_id, petition_id, charity_id) DO UPDATE SET changed_at = excluded.changed_at
      RETURNING owner_user_id, petition_id, charity_id
    ), replacement AS (
      INSERT INTO payment_charges (owner_user_id, petition_id, charity_id)
      SELECT owner_user_id, petition_id, charity_id FROM consent
      RETURNING id
    )
    INSERT INTO decline_replacements (charge_id, replacement_charge_id, owner_user_id, previous_card_id, replacement_card_id)
    SELECT ${declinedId}, id, ${owner}, ${prior.rows[0].card_id}, ${cardId} FROM replacement
  `)
  if (!next.rowCount) throw new PledgeUnavailableError('Pledge unavailable')
  await tx.commit()
}
