import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { createPetition } from '../petitions/create.mts'
import { monthlyCharities } from '../payments/monthly.mts'
import { approveCompletion, requestCollection } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { attachCard } from '../payments/cards.mts'
import { collectionFixture } from '../payments/collection-fixture.mts'
import { requestGrant, decideGrant, startGrantTransfer } from '../payments/grants.mts'
import { recordDeduction } from '../payments/import.mts'
import { decisions } from './audit.mts'
import { adminOverview } from './overview.mts'
import { grantAllocations } from './allocations.mts'
import { paymentOperations } from './payments.mts'

const {
  admin,
  reviewer,
  owner,
  charity,
  other,
  petition,
  dispatch,
  findCharge,
  file,
  cleanPetition,
} = collectionFixture()

test('proposals, outstanding approvals and paid grants reconcile by charity without double counting', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1000)
  await approveCompletion(admin, petition, 'Completed')
  await dispatch(1)
  const chargeId = await findCharge()
  const id = await requestGrant(admin, chargeId, 250, 'reference')
  if (!id) throw new Error('Expected a proposal')
  const initial = {
    id: charity,
    charityName: 'Water',
    proposedCents: '250',
    approvedCents: '0',
    pendingCents: '0',
    payoutsCents: '0',
    outstanding: 1,
    unmatched: 0,
  }
  expect((await grantAllocations()).items).toEqual([initial])
  const { approvedGrants, transfers } = (await adminOverview()).counts
  const transfer = 'private-transfer'
  expect(await startGrantTransfer(admin, chargeId, id, transfer)).toBe(false)
  expect(await decideGrant(reviewer, chargeId, id, 'approve')).toBe(true)
  expect((await adminOverview()).counts).toMatchObject({
    approvedGrants: approvedGrants + 1,
    transfers,
  })
  expect((await grantAllocations()).items).toEqual([
    { ...initial, proposedCents: '0', approvedCents: '250' },
  ])
  expect((await paymentOperations('grants', undefined, charity)).items).toMatchObject([
    { id: chargeId, grant: { id } },
  ])
  expect((await paymentOperations('grants', undefined, other)).items).toEqual([])
  const payout = { chargeId, kind: 'payout', usdCents: 250, grantId: id, eventReference: transfer }
  await expect(recordDeduction(admin, file(payout))).rejects.toThrow('Unapproved grant allocation')
  expect(await startGrantTransfer(owner, chargeId, id, transfer)).toBe(false)
  expect(await startGrantTransfer(admin, chargeId, id, 'invalid reference')).toBe(false)
  const starts = await Promise.all([
    startGrantTransfer(admin, chargeId, id, transfer),
    startGrantTransfer(reviewer, chargeId, id, transfer),
  ])
  expect(starts.filter(Boolean)).toHaveLength(1)
  const events = (await decisions()).items.filter(
    event => event.subject === id && event.decision === 'start_grant_transfer',
  )
  expect(events).toMatchObject([{ actor: starts[0] ? admin : reviewer }])
  expect(JSON.stringify(events)).not.toContain(transfer)
  expect((await adminOverview()).counts).toMatchObject({ approvedGrants, transfers: transfers + 1 })
  expect(await startGrantTransfer(admin, chargeId, id, 'second-attempt')).toBe(false)
  expect(await decideGrant(admin, chargeId, id, 'cancel')).toBe(false)
  expect((await paymentOperations('grants', undefined, charity)).items).toMatchObject([
    {
      id: chargeId,
      availableCents: '1000',
      grant: { id, transferReference: transfer, startedAt: expect.any(String) },
    },
  ])
  expect((await grantAllocations()).items).toEqual([
    { ...initial, proposedCents: '0', pendingCents: '250' },
  ])
  await expect(
    recordDeduction(admin, file({ ...payout, eventReference: 'other' })),
  ).rejects.toThrow('Unapproved grant allocation')
  await expect(
    recordDeduction(admin, file({ chargeId, kind: 'fee', usdCents: 10, eventReference: transfer })),
  ).rejects.toThrow('Adjustment reference conflict')
  expect(await recordDeduction(admin, file(payout))).toMatchObject({ inserted: 1 })
  expect(await recordDeduction(admin, file(payout))).toMatchObject({ duplicates: 1 })
  expect((await paymentOperations('grants', undefined, charity)).items).toEqual([])
  expect((await adminOverview()).counts).toMatchObject({ approvedGrants, transfers })
  const paid = { ...initial, proposedCents: '0', outstanding: 0, payoutsCents: '250' }
  expect((await grantAllocations()).items).toEqual([paid])
  const next = await requestGrant(admin, chargeId, 100, 'second')
  if (!next) throw new Error('Expected another proposal')
  expect(await decideGrant(reviewer, chargeId, next, 'approve')).toBe(true)
  expect(await startGrantTransfer(admin, chargeId, next, transfer)).toBe(false)
  await recordDeduction(
    admin,
    file({ chargeId, kind: 'fee', usdCents: 10, eventReference: 'used' }),
  )
  expect(await startGrantTransfer(admin, chargeId, next, 'used')).toBe(false)
  expect(await decideGrant(admin, chargeId, next, 'cancel')).toBe(true)
  expect((await grantAllocations()).items).toEqual([paid])
  await write(sql`/* seedUnlinkedPayout */
    INSERT INTO payment_entries(charge_id,kind,usd_minor_units,event_reference)
    VALUES (${chargeId},'payout',50,'adjustment:historic-transfer')
  `)
  expect((await grantAllocations()).items).toEqual([{ ...paid, payoutsCents: '300', unmatched: 1 }])
  expect((await grantAllocations(charity)).items).toEqual([])
})

async function seedPage(id: string, card: string, charityIds: string[]) {
  await using tx = await beginTransaction()
  await createPetition(tx, { id, authorId: owner, title: 'Grant page', charityIds })
  await tx(sql`/* seedPagePledges */
    INSERT INTO card_pledges(owner_user_id,petition_id,card_id,charity_id,usd_minor_units)
    SELECT ${owner},${id},${card}, unnest(${charityIds}::uuid[]), 500
  `)
  await tx.commit()
  await approveCompletion(admin, id, 'Completed')
  await requestCollection(admin, id)
  await write(sql`/* seedPageMovements */
    WITH charged AS (
      INSERT INTO payment_charges(owner_user_id,petition_id,charity_id,state,provider_reference)
      SELECT owner_user_id,petition_id,charity_id,'settled',uuidv7()::text
        FROM card_pledges WHERE petition_id = ${id}
      RETURNING id
    )
    INSERT INTO payment_entries(charge_id,kind,usd_minor_units,event_reference,recorded_at)
    SELECT c.id,kind,amount,kind::text || ':' || c.id::text, '2000-01-01T00:00:00Z'
      FROM charged c CROSS JOIN (VALUES ('settlement'::ledger_kinds,500),('payout',40)) m(kind,amount)
  `)
}

test('a charity receiving two grants appears once when both reports cross a page boundary', async () => {
  const ids = Array.from({ length: 31 }, () => Bun.randomUUIDv7())
    .toSorted()
    .toReversed()
  const first = Bun.randomUUIDv7()
  const second = Bun.randomUUIDv7()
  const card = await attachCard(owner, 'fake-valid-nonce')
  await write(sql`/* seedGrantBeneficiaries */
    WITH created AS (
      INSERT INTO topics(id,type,name) SELECT id,'charity',id::text FROM unnest(${ids}::uuid[]) t(id) RETURNING id
    )
    INSERT INTO verified_charities(charity_id, verified_by_id) SELECT id,${admin} FROM created
  `)
  try {
    await seedPage(first, card, ids.slice(0, 16))
    await seedPage(second, card, ids.slice(15))
    const grants = await grantAllocations()
    const balances = await monthlyCharities('2000-01')
    expect(grants.nextCursor).toBe(ids[29])
    expect(balances?.nextCursor).toBe(ids[29])
    expect(grants.items.map(row => row.id)).toEqual(ids.slice(0, 30))
    expect(balances?.charities.map(row => row.charityId)).toEqual(ids.slice(0, 30))
    expect(grants.items[15]).toMatchObject({ payoutsCents: '80', unmatched: 2 })
    expect(balances?.charities[15]).toMatchObject({ payoutsCents: '80', closingCents: '920' })
    expect(await grantAllocations(ids[29])).toMatchObject({
      items: [{ id: ids[30] }],
      nextCursor: null,
    })
    expect(await monthlyCharities('2000-01', ids[29])).toMatchObject({
      charities: [{ charityId: ids[30] }],
      nextCursor: null,
    })
  } finally {
    await cleanPetition(first)
    await cleanPetition(second)
    await write(sql`/* removeGrantBeneficiaries */
      WITH unverified AS (DELETE FROM verified_charities WHERE charity_id=ANY(${ids}::uuid[]))
      DELETE FROM topics WHERE id=ANY(${ids}::uuid[])
    `)
  }
})
