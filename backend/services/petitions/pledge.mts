import { guardOwner } from '../accounts/closure.mts'
import sql from 'sql-template-strings'
import { lockPetition, lockForNewPledge } from './lock.mts'
import { beginTransaction, type TransactionQuery } from '../../data-stores/psql/index.mts'

export class PledgeUnavailableError extends Error {}

type Edit = {
  revision: string
  charityId: string
  destinationId: string
  usdCents: number
}

export async function editPledge(ownerId: string, petitionId: string, edit: Edit) {
  await using transaction = await beginTransaction()
  if (!(await guardOwner(transaction, ownerId)))
    throw new PledgeUnavailableError('Account unavailable')
  await lockPetition(transaction, petitionId)
  // Replace rather than overwrite the promise so both accounting periods remain accurate.
  // A conflict on the new beneficiary rolls back the revocation too.
  const original = await withdraw(transaction, ownerId, petitionId, edit.charityId, edit.revision)
  if (edit.charityId === edit.destinationId && original.amount === String(edit.usdCents))
    throw new PledgeUnavailableError('Unchanged pledge')
  await insertPledge(
    transaction,
    ownerId,
    original.card,
    petitionId,
    edit.destinationId,
    edit.usdCents,
  )
  await transaction.commit()
}

export async function pledgeCard(
  ownerId: string,
  cardId: string,
  petitionId: string,
  charityId: string,
  usdCents: number,
) {
  await using transaction = await beginTransaction()
  if (!(await guardOwner(transaction, ownerId)))
    throw new PledgeUnavailableError('Account unavailable')
  await lockForNewPledge(transaction, petitionId)
  await insertPledge(transaction, ownerId, cardId, petitionId, charityId, usdCents)
  await transaction.commit()
}

async function insertPledge(
  transaction: TransactionQuery,
  ownerId: string,
  cardId: string,
  petitionId: string,
  charityId: string,
  usdCents: number,
) {
  if (!Number.isSafeInteger(usdCents) || usdCents <= 0) throw new Error('Invalid USD cents')
  const result = await transaction(sql`/* pledgeCard */
    INSERT INTO card_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at)
    SELECT cards.owner_user_id, cards.id, beneficiaries.petition_id, beneficiaries.charity_id, ${usdCents}, statement_timestamp()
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
    ORDER BY cards.owner_user_id, beneficiaries.petition_id, beneficiaries.charity_id
    ON CONFLICT (owner_user_id, petition_id, charity_id) DO NOTHING
  `)
  if (!result.rowCount) throw new PledgeUnavailableError('Pledge unavailable')
}

export async function revokePledge(
  ownerId: string,
  petitionId: string,
  charityId: string,
  revision?: string,
) {
  await using transaction = await beginTransaction()
  await lockPetition(transaction, petitionId)
  await withdraw(transaction, ownerId, petitionId, charityId, revision)
  await transaction.commit()
}

async function withdraw(
  transaction: TransactionQuery,
  ownerId: string,
  petitionId: string,
  charityId: string,
  revision?: string,
) {
  const result = await transaction<{ card: string; amount: string }>(sql`/* revokePledge */
    WITH withdrawn AS (
      DELETE FROM card_pledges p
      WHERE owner_user_id = ${ownerId} AND petition_id = ${petitionId} AND charity_id = ${charityId}
        AND (${revision ?? null}::bigint IS NULL OR
          (extract(epoch FROM GREATEST(p.pledged_at, (SELECT changed_at FROM pledge_card_changes
            WHERE owner_user_id=p.owner_user_id AND petition_id=p.petition_id AND charity_id=p.charity_id))) * 1000000)::bigint = ${revision ?? null}::bigint)
        AND NOT EXISTS (SELECT 1 FROM petition_completions WHERE petition_id = ${petitionId})
      RETURNING owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at
    )
    INSERT INTO revoked_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at)
    SELECT owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at FROM withdrawn
    RETURNING card_id AS card, usd_minor_units::text AS amount
  `)
  if (!result.rowCount) throw new PledgeUnavailableError('Cannot revoke pledge')
  return result.rows[0]
}
