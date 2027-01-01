import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { expect, test } from 'bun:test'
import { pledgeHistory } from '../accounts/pledges.mts'
import { ledgerIndex } from '../petitions/accounting.mts'
import { charityAccounting } from '../petitions/charity-accounting.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import { recordDeduction } from './import.mts'
import { compareStatement } from './statement.mts'

const { admin, owner, reviewer, charity, other, petition, dispatch, file, approvedGrant } =
  collectionFixture()

async function receipts() {
  return (await pledgeHistory(owner, undefined, 'receipts')).pledges
}

async function verify(refunded: string, fees: string, balance: string) {
  const [publicReport, first, second, privateRows] = await Promise.all([
    paymentAccounting(petition),
    charityAccounting(charity, undefined, false),
    charityAccounting(other, undefined, false),
    receipts(),
  ])
  const water = {
    pledgedCents: '1200',
    settledCents: '1200',
    refundsCents: refunded,
    feesCents: '0',
    balanceCents: balance,
  }
  const shelter = {
    pledgedCents: '500',
    settledCents: '500',
    refundsCents: '0',
    feesCents: fees,
    balanceCents: fees === '0' ? '500' : '493',
  }
  expect(publicReport?.checks).toMatchObject({
    matched: true,
    charityPledgedCents: '1700',
    ledgerBalanceCents: refunded === '0' ? '1700' : '1493',
  })
  expect(publicReport?.charities).toMatchObject([water, shelter])
  expect(first?.totals).toMatchObject(water)
  expect(second?.totals).toMatchObject(shelter)
  expect(first?.petitions).toContainEqual(expect.objectContaining({ id: petition, ...water }))
  expect(second?.petitions).toContainEqual(expect.objectContaining({ id: petition, ...shelter }))
  expect(privateRows).toHaveLength(2)
  expect(privateRows.find(r => r.charityId === charity)).toMatchObject({
    refundedCents: refunded,
    pledgedCents: '1200',
    status: 'settled',
  })
  expect(privateRows.find(r => r.charityId === other)).toMatchObject({
    refundedCents: '0',
    pledgedCents: '500',
    status: 'settled',
  })
  const visible = JSON.stringify([publicReport, first, second])
  expect(visible).not.toContain(owner)
  for (const row of privateRows) {
    if (!row.receiptReference) throw new Error('Missing receipt')
    expect(visible).not.toContain(row.receiptReference)
  }
}

test('two beneficiaries keep exact receipts and balances through rollback, concurrent replay and a conflicting credit', async () => {
  const initial = (await ledgerIndex()).accounting
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1200)
  await pledgeCard(owner, card, petition, other, 500)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(2)
  const rows = await receipts()
  const first = rows.find(row => row.charityId === charity)?.receiptReference
  const second = rows.find(row => row.charityId === other)?.receiptReference
  if (!first || !second) throw new Error('Expected both sale references')
  const refund = { chargeId: first, kind: 'refund', usdCents: 200, eventReference: 'water-credit' }
  const fee = { chargeId: second, kind: 'fee', usdCents: 7, eventReference: 'shelter-fee' }
  const batch = file(refund, fee)
  expect(await recordDeduction(admin, batch, true)).toMatchObject({ inserted: 2 })
  await verify('0', '0', '1200')
  const results = await Promise.all([recordDeduction(admin, batch), recordDeduction(admin, batch)])
  expect(results.map(result => result.inserted).toSorted((a, b) => a - b)).toEqual([0, 2])
  await expect(
    recordDeduction(
      admin,
      file({ ...fee, eventReference: 'must-rollback' }, { ...refund, usdCents: 201 }),
    ),
  ).rejects.toThrow()
  await verify('200', '7', '1000')
  expect((await pledgeHistory(reviewer, undefined, 'receipts')).pledges).toEqual([])
  const statement = [
    {
      charityId: charity,
      kind: 'settlement',
      usdCents: 1200,
      eventReference: `settlement:preview-${first}`,
    },
    {
      charityId: other,
      kind: 'settlement',
      usdCents: 500,
      eventReference: `settlement:preview-${second}`,
    },
    {
      charityId: charity,
      kind: 'refund',
      usdCents: 200,
      eventReference: 'adjustment:water-credit',
    },
    { charityId: other, kind: 'fee', usdCents: 7, eventReference: 'adjustment:shelter-fee' },
  ]
  expect(await compareStatement(petition, statement)).toEqual({ matched: 4, discrepancies: [] })
  statement[2].charityId = other
  expect(await compareStatement(petition, statement)).toMatchObject({
    matched: 3,
    discrepancies: [{ issues: ['beneficiary'] }],
  })
  const { accounting } = await ledgerIndex()
  expect(BigInt(accounting.balanceCents) - BigInt(initial.balanceCents)).toBe(1493n)
  expect(BigInt(accounting.settledCents) - BigInt(initial.settledCents)).toBe(1700n)
  expect(BigInt(accounting.pledgedCents) - BigInt(initial.pledgedCents)).toBe(1700n)
})

test('equal petition totals do not hide opposite grant discrepancies for two charities', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 600)
  await pledgeCard(owner, card, petition, other, 800)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(2)
  const entries = await Promise.all(
    (await receipts()).map(async row => {
      const chargeId = row.receiptReference
      if (!chargeId) throw new Error('Missing receipt reference')
      const usdCents = row.charityId === charity ? 200 : 300
      const grantId = await approvedGrant(chargeId, usdCents, `payout-${row.charityId}`)
      return {
        kind: 'payout',
        chargeId,
        grantId,
        usdCents,
        eventReference: `payout-${row.charityId}`,
      }
    }),
  )
  expect(await recordDeduction(admin, file(...entries))).toMatchObject({ inserted: 2 })
  expect((await paymentAccounting(petition))?.checks.matched).toBe(true)
  // Simulate a historical one-cent allocation error in each direction.
  const changed = await write(sql`/* seedGrantDiscrepancies */
    UPDATE grant_requests SET usd_minor_units = CASE WHEN usd_minor_units=200 THEN 201 ELSE 299 END
    WHERE id=ANY(${entries.map(entry => entry.grantId)}::uuid[])
  `)
  expect(changed.rowCount).toBe(2)
  const report = await paymentAccounting(petition)
  expect(report?.checks).toMatchObject({
    matched: false,
    linkedGrantCents: '500',
    payoutsCents: '500',
    grantMismatches: 2,
    ledgerBalanceCents: '900',
  })
  expect(report?.charities).toMatchObject([
    { grantMismatches: 1, linkedGrantCents: '201', payoutsCents: '200' },
    { grantMismatches: 1, linkedGrantCents: '299', payoutsCents: '300' },
  ])
})
