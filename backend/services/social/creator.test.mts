import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { attachCard } from '../payments/cards.mts'
import { collectionFixture } from '../payments/collection-fixture.mts'
import { recordDeduction } from '../payments/import.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { creatorResults } from './creator.mts'

const { owner, petition, charity, other, admin, dispatch, file, findCharge } = collectionFixture()

test('creator conversion spans older pledges and keeps gross settlement separate from fees', async () => {
  await write(sql`/* publishCreatorPetition */
    INSERT INTO post_details (post_id, topic_id, body)
    VALUES (${petition}, ${charity}, 'Publish repair dates')
  `)
  const declined = await attachCard(owner, 'fake-processor-declined-visa-nonce')
  await pledgeCard(owner, declined, petition, other, 310)
  await write(sql`/* creatorPledgeBeforeWindow */
    UPDATE card_pledges SET pledged_at = now() - interval '13 months'
    WHERE petition_id=${petition} AND charity_id=${other} AND owner_user_id=${owner}
  `)
  const paid = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, paid, petition, charity, 720)
  await approveCompletion(admin, petition, 'Public dates confirmed')
  await dispatch(2)
  const chargeId = await findCharge()
  const fee = { chargeId, kind: 'fee', usdCents: 25, eventReference: 'creator-fee' }
  expect(await recordDeduction(admin, file(fee))).toMatchObject({ inserted: 1 })

  const results = await creatorResults(owner)
  expect(results).toMatchObject({
    petitions: 1,
    fulfilled: 1,
    supporters: 1,
    pledges: 2,
    settledPledges: 1,
    pledgedCents: '1030',
    settledCents: '720',
    charities: [
      { id: other, pledges: 1, settledPledges: 0, pledgedCents: '310', settledCents: '0' },
      { id: charity, pledges: 1, settledPledges: 1, pledgedCents: '720', settledCents: '720' },
    ],
  })
  const recent = results.months.filter(month => month.pledges > 0)
  expect(recent).toMatchObject([
    { pledges: 1, settledPledges: 1, pledgedCents: '720', settledCents: '720' },
  ])
  expect(JSON.stringify(results)).not.toContain(chargeId)
  expect(JSON.stringify(results)).not.toContain(fee.eventReference)
})
