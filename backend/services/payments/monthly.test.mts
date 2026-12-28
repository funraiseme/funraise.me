import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { createPetition } from '../petitions/create.mts'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { approveCompletion, requestCollection } from '../petitions/completion.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import { monthlyAccounting } from './monthly.mts'

const { admin, owner, petition, charity, other, cleanPetition } = collectionFixture()

async function seedHistory(second: string) {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await using tx = await beginTransaction()
  await createPetition(tx, {
    id: second,
    authorId: owner,
    title: 'Other petition',
    charityIds: [other],
  })
  const pledges = await tx(sql`/* historicalPledges */
    WITH withdrawn AS (
      INSERT INTO revoked_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at, revoked_at)
      VALUES (${owner}, ${card}, ${second}, ${other}, 700, '2000-02-01 00:00Z', '2000-03-01 00:00Z')
    )
    INSERT INTO card_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at)
    VALUES (${owner}, ${card}, ${petition}, ${charity}, 500, '2000-02-28 00:00Z')
  `)
  expect(pledges.rowCount).toBe(1)
  await tx.commit()
}

async function seedSettlement() {
  await approveCompletion(admin, petition, 'Completed')
  await requestCollection(admin, petition)
  const movements = await write(sql`/* historicalMovements */
    WITH charge AS (
      INSERT INTO payment_charges (owner_user_id, petition_id, charity_id, state, provider_reference)
      VALUES (${owner}, ${petition}, ${charity}, 'settled', 'preview-monthly')
      RETURNING id
    )
    INSERT INTO payment_entries (charge_id, kind, usd_minor_units, event_reference, recorded_at)
    SELECT id, movement.kind, amount, reference, recorded FROM charge CROSS JOIN
      (VALUES
        ('settlement'::ledger_kinds, 500, 'settlement:preview-monthly', '2000-02-29 23:59:59.999999Z'::timestamptz),
        ('fee', 23, 'adjustment:monthly-fee', '2000-03-01 00:00Z')
      ) AS movement(kind, amount, reference, recorded)
  `)
  expect(movements.rowCount).toBe(2)
}

test('monthly totals preserve canceled pledges, separate later deductions and expose only aggregate fields', async () => {
  const second = Bun.randomUUIDv7()
  try {
    await seedHistory(second)
    await seedSettlement()
    const [february, march] = await Promise.all([
      monthlyAccounting('2000-02'),
      monthlyAccounting('2000-03'),
    ])
    expect(february).toEqual({
      currency: 'USD',
      timeZone: 'UTC',
      month: '2000-02',
      currentMonth: expect.stringMatching(/^\d{4}-\d{2}$/u),
      inProgress: false,
      totals: {
        newPledgesCents: '1200',
        canceledPledgesCents: '0',
        settledCents: '500',
        feesCents: '0',
        refundsCents: '0',
        disputesCents: '0',
        payoutsCents: '0',
        netChangeCents: '500',
      },
    })
    expect(march?.totals).toEqual({
      newPledgesCents: '0',
      canceledPledgesCents: '700',
      settledCents: '0',
      feesCents: '23',
      refundsCents: '0',
      disputesCents: '0',
      payoutsCents: '0',
      netChangeCents: '-23',
    })
  } finally {
    await write(
      sql`/* cleanHistoricalPledges */ DELETE FROM revoked_pledges WHERE petition_id = ${second}`,
    )
    await cleanPetition(second)
  }
})
