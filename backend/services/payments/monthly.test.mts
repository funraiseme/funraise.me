import { donorStatement, grantReconciliation, reportYear } from './annual.mts'
import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { createPetition } from '../petitions/create.mts'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { approveCompletion, requestCollection } from '../petitions/completion.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import { monthlyAccounting, monthlyCharities } from './monthly.mts'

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
    const comparison = await monthlyCharities('2000-03')
    expect(comparison?.charities).toEqual([
      {
        charityId: charity,
        charityName: 'Water',
        openingCents: '500',
        closingCents: '477',
        settledCents: '0',
        payoutsCents: '0',
        disputesCents: '0',
        feesCents: '23',
        refundsCents: '0',
        netChangeCents: '-23',
      },
    ])
    expect((await monthlyCharities('2000-04'))?.charities).toMatchObject([
      { openingCents: '477', netChangeCents: '0', closingCents: '477' },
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

test('monthly totals reconcile across page boundaries inside one timestamp and charge', async () => {
  const second = Bun.randomUUIDv7()
  try {
    await seedHistory(second)
    await seedSettlement()
    const adjustments = await write(sql`/* monthlyTiedHistory */
      WITH promises AS (
        INSERT INTO revoked_pledges (owner_user_id,card_id,petition_id,charity_id,usd_minor_units,pledged_at,revoked_at)
        SELECT owner_user_id,card_id,petition_id,charity_id,100,'2000-02-29 23:59:59.000123Z','2000-03-01 00:00:00.000123Z'
        FROM revoked_pledges CROSS JOIN generate_series(1,5001) WHERE petition_id=${second}
      )
      INSERT INTO payment_entries (charge_id,kind,usd_minor_units,event_reference,recorded_at)
      SELECT id,CASE WHEN n%2=0 THEN 'fee' ELSE 'dispute' END::ledger_kinds,
        1,'adjustment:monthly-tie-'||n,'2000-03-01 00:00:00.000123Z'
      FROM payment_charges CROSS JOIN generate_series(1,5001) n WHERE petition_id=${petition}
    `)
    expect(adjustments.rowCount).toBe(5001)
    const [february, march, before, during, after, ledger] = await Promise.all([
      monthlyAccounting('2000-02'),
      monthlyAccounting('2000-03'),
      monthlyCharities('2000-02'),
      monthlyCharities('2000-03'),
      monthlyCharities('2000-04'),
      paymentAccounting(petition),
    ])
    expect(february?.totals.newPledgesCents).toBe('501300')
    expect(march?.totals).toMatchObject({
      canceledPledgesCents: '500800',
      feesCents: '2523',
      disputesCents: '2501',
      netChangeCents: '-5024',
    })
    expect(before?.charities).toMatchObject([{ closingCents: '500', feesCents: '0' }])
    expect(during?.charities).toMatchObject([
      {
        charityId: charity,
        openingCents: '500',
        closingCents: '-4524',
        feesCents: march?.totals.feesCents,
        disputesCents: march?.totals.disputesCents,
        netChangeCents: march?.totals.netChangeCents,
      },
    ])
    expect(after?.charities).toMatchObject([
      {
        openingCents: '-4524',
        closingCents: ledger?.charities[0].balanceCents,
      },
    ])
  } finally {
    await cleanPetition(second)
  }
})

test('annual reports separate donor payments from grant movements across the UTC year boundary', async () => {
  const second = Bun.randomUUIDv7()
  const prior = reportYear('2000')
  const period = reportYear('2001')
  if (!prior || !period) throw new Error('Expected historical years')
  try {
    await seedHistory(second)
    await seedSettlement()
    const later = await write(sql`/* yearBoundaryAdjustments */
      INSERT INTO payment_entries (charge_id,kind,usd_minor_units,event_reference,recorded_at)
      SELECT c.id,m.kind,m.amount,m.reference,m.recorded FROM payment_charges c CROSS JOIN
        (VALUES
          ('refund'::ledger_kinds,75,'adjustment:annual-refund','2001-01-01T00:00:00Z'::timestamptz),
          ('payout',310,'adjustment:annual-grant','2001-12-31T23:59:59.999999Z'),
          ('dispute',28,'adjustment:annual-dispute','2002-01-01T00:00:00Z')
        ) AS m(kind,amount,reference,recorded)
      WHERE c.petition_id=${petition}
    `)
    expect(later.rowCount).toBe(3)
    const [sale, refund, outsider, grants] = await Promise.all([
      donorStatement(owner, prior),
      donorStatement(owner, period),
      donorStatement(admin, period),
      grantReconciliation(petition, period),
    ])
    expect(sale.months).toEqual([{ month: '2000-02', settledCents: '500', refundsCents: '0' }])
    expect(refund).toEqual({
      ...period.metadata,
      scope: 'myPayments',
      months: [{ month: '2001-01', settledCents: '0', refundsCents: '75' }],
      totals: { settledCents: '0', refundsCents: '75', netCents: '-75' },
    })
    expect(outsider.months).toEqual([])
    const empty = {
      openingCents: '0',
      settledCents: '0',
      feesCents: '0',
      refundsCents: '0',
      disputesCents: '0',
      payoutsCents: '0',
      closingCents: '0',
    }
    expect(grants).toEqual({
      ...period.metadata,
      scope: 'grants',
      petitionId: petition,
      charities: [
        {
          ...empty,
          charityId: charity,
          charityName: 'Water',
          openingCents: '477',
          refundsCents: '75',
          payoutsCents: '310',
          closingCents: '92',
        },
        { ...empty, charityId: other, charityName: 'Shelter' },
      ],
    })
  } finally {
    await write(
      sql`/* clearAnnualWithdrawals */ DELETE FROM revoked_pledges WHERE petition_id=${second}`,
    )
    await cleanPetition(second)
  }
})
