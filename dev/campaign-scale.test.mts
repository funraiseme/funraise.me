import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../backend/data-stores/psql/index.mts'
import { pledgeHistory } from '../backend/services/accounts/pledges.mts'
import { paymentAccounting } from '../backend/services/payments/accounting.mts'
import { attachCard } from '../backend/services/payments/cards.mts'
import { collectPledge } from '../backend/services/payments/charges.mts'
import { collectionFixture } from '../backend/services/payments/collection-fixture.mts'
import { attestStatement, statementChecks } from '../backend/services/payments/statement-sweep.mts'
import { statementFingerprint } from '../backend/services/payments/statement-stream.mts'
import { approveCompletion, requestCollection } from '../backend/services/petitions/completion.mts'
import { pledgeCard } from '../backend/services/petitions/pledge.mts'
import { withLoadDonors } from './load-donors.mts'

const { admin, owner, petition, charity, other, cleanPetition } = collectionFixture()

async function seedCampaign(donors: string[]) {
  const cards = await write(sql`/* seedCampaignPledges */
    WITH cards AS (
      INSERT INTO saved_cards(owner_user_id) SELECT unnest(${donors}::uuid[]) RETURNING id,owner_user_id
    )
    INSERT INTO card_pledges(owner_user_id,card_id,petition_id,charity_id,usd_minor_units,pledged_at)
    SELECT c.owner_user_id,c.id,b.petition_id,b.charity_id,CASE WHEN b.charity_id=${charity} THEN 100 ELSE 200 END,now()
    FROM cards c CROSS JOIN petition_charities b WHERE b.petition_id=${petition}
  `)
  expect(cards.rowCount).toBe(99998)
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 100)
  await pledgeCard(owner, card, petition, other, 200)
  await approveCompletion(admin, petition, 'Verified')
  await requestCollection(admin, petition)
  const seeded = await write(sql`/* seedCampaignSettlements */
    WITH charges AS (
      INSERT INTO payment_charges(owner_user_id,petition_id,charity_id,state,provider_reference)
      SELECT owner_user_id,petition_id,charity_id,'settled',owner_user_id::text||'-'||charity_id::text
      FROM card_pledges WHERE petition_id=${petition} AND owner_user_id<>${owner}
      RETURNING id,charity_id,provider_reference
    )
    INSERT INTO payment_entries(charge_id,kind,usd_minor_units,event_reference)
    SELECT id,'settlement',CASE WHEN charity_id=${charity} THEN 100 ELSE 200 END,'settlement:'||provider_reference FROM charges
  `)
  expect(seeded.rowCount).toBe(99998)
  // The fixture grows an empty ledger by five orders of magnitude in one statement.
  // Refresh planner statistics before measuring reads instead of racing autovacuum.
  await write(sql`/* analyzeCampaign */ ANALYZE payment_charges, payment_entries, card_pledges`)
  const { rows } = await write<{ id: string; charity_id: string }>(sql`/* seedCampaignClaims */
    INSERT INTO payment_charges(owner_user_id,petition_id,charity_id)
    SELECT owner_user_id,petition_id,charity_id FROM card_pledges WHERE petition_id=${petition} AND owner_user_id=${owner}
    RETURNING id,charity_id
  `)
  expect(rows).toHaveLength(2)
  await Promise.all(rows.flatMap(({ id }) => [collectPledge(id), collectPledge(id)]))
  return rows
}

async function* externalReport(donors: string[], claims: { id: string; charity_id: string }[]) {
  for (const donor of donors.toSorted()) {
    for (const id of [charity, other]) {
      yield JSON.stringify({
        eventReference: `settlement:${donor}-${id}`,
        kind: 'settlement',
        charityId: id,
        usdCents: id === charity ? 100 : 200,
      })
    }
  }
  for (const { id, charity_id } of claims.toSorted((a, b) => a.id.localeCompare(b.id))) {
    yield JSON.stringify({
      eventReference: `settlement:preview-${id}`,
      kind: 'settlement',
      charityId: charity_id,
      usdCents: charity_id === charity ? 100 : 200,
    })
  }
}

test('100000 pledges reconcile across both charities after concurrent delivery', async () => {
  await withLoadDonors(49999, async donors => {
    try {
      const claims = await seedCampaign(donors)
      const report = await statementFingerprint(externalReport(donors, claims), 100000)
      await attestStatement(admin, petition, new Date(), report)
      expect((await statementChecks(null)).rows).toContainEqual(
        expect.objectContaining({ post_id: petition, mismatch: false }),
      )
      expect((await paymentAccounting(petition))?.charities.map(c => c.balanceCents)).toEqual([
        '5000000',
        '10000000',
      ])
      expect((await pledgeHistory(owner, undefined, 'receipts')).pledges).toHaveLength(2)
    } finally {
      await cleanPetition(petition)
    }
  })
})
