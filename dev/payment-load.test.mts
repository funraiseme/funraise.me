import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../backend/data-stores/psql/index.mts'
import { paymentAccounting } from '../backend/services/payments/accounting.mts'
import { attachCard } from '../backend/services/payments/cards.mts'
import { collectionFixture } from '../backend/services/payments/collection-fixture.mts'
import { approveCompletion } from '../backend/services/petitions/completion.mts'
import { pledgeCard } from '../backend/services/petitions/pledge.mts'

const { admin, petition, charity, other, dispatch, cleanPetition } = collectionFixture()

test('concurrent pledges and parallel collection preserve both beneficiary totals', async () => {
  const donors = Array.from({ length: 16 }, () => Bun.randomUUIDv7())
  const seeded = await write(sql`/* seedConcurrentDonors */
    INSERT INTO users (id, role) SELECT unnest(${donors}::uuid[]), 'member'
  `)
  expect(seeded.rowCount).toBe(donors.length)
  try {
    const cards = await Promise.all(
      donors.map(async donor => ({
        donor,
        card: await attachCard(donor, 'fake-valid-nonce'),
      })),
    )
    const results = await Promise.allSettled(
      cards.flatMap(({ donor, card }) =>
        [charity, other].map(beneficiary =>
          pledgeCard(donor, card, petition, beneficiary, beneficiary === charity ? 100 : 200),
        ),
      ),
    )
    expect(results.filter(row => row.status === 'rejected')).toHaveLength(0)
    await approveCompletion(admin, petition, 'Verified')
    await dispatch(results.length)
    const totals = await paymentAccounting(petition)
    expect(totals?.charities.map(row => row.settledCents)).toEqual(['1600', '3200'])
    const ledger = await write(sql`/* verifyConcurrentCharges */
      SELECT c.id FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
      WHERE c.petition_id=${petition} AND e.kind='settlement' LIMIT 33
    `)
    expect(ledger.rowCount).toBe(results.length)
  } finally {
    await cleanPetition(petition)
    const removed = await write(sql`/* cleanConcurrentDonors */
      WITH cards AS (DELETE FROM saved_cards WHERE owner_user_id=ANY(${donors}::uuid[]))
      DELETE FROM users WHERE id=ANY(${donors}::uuid[])
    `)
    expect(removed.rowCount).toBe(donors.length)
  }
})
