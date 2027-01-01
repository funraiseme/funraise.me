import { grantAllocations } from '../admin/allocations.mts'
import { decisions } from '../admin/audit.mts'
import { bootstrapAdmin } from '../admin/bootstrap.mts'
import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { paymentOperations } from '../admin/payments.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import { decideGrant, lockSettledCharges, requestGrant, startGrantTransfer } from './grants.mts'
import { recordDeduction } from './import.mts'

const {
  admin,
  reviewer,
  owner,
  charity,
  other,
  petition,
  dispatch,
  findCharge,
  approvedGrant,
  file,
} = collectionFixture()

async function settledCharge() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1000)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  return findCharge()
}

function payment(chargeId: string) {
  return { chargeId, kind: 'payout', usdCents: 400, eventReference: 'grant-transfer' }
}

test('a grant requires two active administrators and stays out of the public ledger until paid', async () => {
  const charge = await settledCharge()
  const verification = 'verification-7'
  expect(await requestGrant(owner, charge, 400, verification)).toBeNull()
  expect(await requestGrant(admin, charge, 400, 'invalid reference')).toBeNull()
  expect(await requestGrant(admin, charge, 0, verification)).toBeNull()
  expect(await requestGrant(admin, charge, 1001, verification)).toBeNull()
  const propose = () => requestGrant(admin, charge, 400, verification)
  const requests = await Promise.all([propose(), propose()])
  expect(requests.filter(Boolean)).toHaveLength(1)
  const grantId = requests.find(Boolean)
  if (!grantId) throw new Error('Expected one grant')
  const report = file({ ...payment(charge), grantId })
  expect(await decideGrant(owner, charge, grantId, 'approve')).toBe(false)
  expect(await decideGrant(admin, charge, grantId, 'approve')).toBe(false)
  expect(await decideGrant(reviewer, charge, petition, 'approve')).toBe(false)
  await expect(recordDeduction(admin, report)).rejects.toThrow()
  expect(await decideGrant(reviewer, charge, grantId, 'approve')).toBe(true)
  expect(await decideGrant(reviewer, charge, grantId, 'approve')).toBe(false)
  expect((await paymentOperations('settled')).items.find(item => item.id === charge)).toMatchObject(
    {
      availableCents: '1000',
      verified: true,
      grant: {
        id: grantId,
        cents: '400',
        requestedBy: admin,
        approved: true,
        verificationReference: verification,
      },
    },
  )
  const publicTotals = await paymentAccounting(petition)
  expect(publicTotals?.charities[0]).toMatchObject({ balanceCents: '1000', payoutsCents: '0' })
  expect(publicTotals?.checks).toMatchObject({ matched: true, linkedGrantCents: '0' })
  expect(JSON.stringify(publicTotals)).not.toContain(verification)
  expect(await decideGrant(owner, charge, grantId, 'cancel')).toBe(false)
  expect(await decideGrant(admin, charge, grantId, 'cancel')).toBe(true)
  expect(await decideGrant(reviewer, charge, grantId, 'approve')).toBe(false)
  const replacement = await approvedGrant(charge, 400, 'grant-transfer')
  await expect(recordDeduction(admin, report)).rejects.toThrow()
  await expect(recordDeduction(admin, file(payment(charge)))).rejects.toThrow()
  await expect(
    recordDeduction(admin, file({ ...payment(charge), grantId: replacement, usdCents: 399 })),
  ).rejects.toThrow()
  expect(
    await recordDeduction(admin, file({ ...payment(charge), grantId: replacement })),
  ).toMatchObject({ inserted: 1 })
  expect(await decideGrant(admin, charge, replacement, 'cancel')).toBe(false)
  await expect(recordDeduction(admin, report)).rejects.toThrow()
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    balanceCents: '600',
    payoutsCents: '400',
  })
  const { items } = await decisions()
  expect(
    items
      .filter(row => row.subject === grantId)
      .map(({ decision, actor }) => ({ decision, actor })),
  ).toEqual([
    { decision: 'cancel_grant', actor: admin },
    { decision: 'approve_grant', actor: reviewer },
    { decision: 'request_grant', actor: admin },
  ])
  expect(items[0]).toMatchObject({ decision: 'import_adjustment', actor: admin })
  expect(JSON.stringify(items)).not.toContain(verification)
})

const expectRoleConflict = (operator: string) =>
  expect(
    bootstrapAdmin({
      operation: 'grant',
      operator,
      member: owner,
      email: 'payments@example.test',
      apply: false,
    }),
  ).rejects.toMatchObject({ code: '55P03' })

test('payment decisions hold the proposer and reviewer roles until commit', async () => {
  const charge = await settledCharge()
  expect(await requestGrant(admin, charge, 400, 'case-lock')).not.toBeNull()
  await using tx = await beginTransaction()
  expect(await lockSettledCharges(tx, [charge], reviewer)).toBe(true)
  await expectRoleConflict(admin)
  await expectRoleConflict(reviewer)
  await tx.rollback()
})

test('a revoked proposer blocks approval but a remaining administrator can cancel the stale grant', async () => {
  const charge = await settledCharge()
  const change = { operator: reviewer, member: admin, apply: true, email: 'grants@example.test' }
  await write(sql`/* verifyGrantAdministrators */
    WITH profiles AS (
      INSERT INTO user_profiles (user_id,name) VALUES (${admin},'Grants'),(${reviewer},'Review')
    )
    INSERT INTO user_emails (user_id,address,locale)
    VALUES (${admin},${change.email},'en'),(${reviewer},'grants-review@example.test','en')
  `)
  const id = await requestGrant(admin, charge, 400, 'case-9')
  if (!id) throw new Error('Expected a grant')
  expect(await bootstrapAdmin({ ...change, operation: 'revoke' })).toBe(true)
  expect(await decideGrant(reviewer, charge, id, 'approve')).toBe(false)
  expect(await bootstrapAdmin({ ...change, operation: 'grant' })).toBe(true)
  expect(await decideGrant(reviewer, charge, id, 'approve')).toBe(false)
  expect(await decideGrant(reviewer, charge, id, 'cancel')).toBe(true)
  expect(await bootstrapAdmin({ ...change, operation: 'revoke' })).toBe(true)
  const replacement = await requestGrant(reviewer, charge, 400, 'replacement')
  if (!replacement) throw new Error('Expected a replacement grant')
  expect(await decideGrant(admin, charge, replacement, 'approve')).toBe(false)
  expect(await bootstrapAdmin({ ...change, operation: 'grant' })).toBe(true)
  expect(await decideGrant(admin, charge, replacement, 'approve')).toBe(true)
  expect(await startGrantTransfer(admin, charge, replacement, 'grant-transfer')).toBe(true)
  const report = file({ ...payment(charge), grantId: replacement })
  expect(await bootstrapAdmin({ ...change, operation: 'revoke' })).toBe(true)
  await expect(recordDeduction(reviewer, report)).rejects.toThrow('Unapproved grant allocation')
  expect(await bootstrapAdmin({ ...change, operation: 'grant' })).toBe(true)
  await expect(recordDeduction(reviewer, report)).rejects.toThrow('Unapproved grant allocation')
  expect((await paymentOperations('grants', undefined, charity)).items[0]?.grant).toMatchObject({
    stale: true,
    approved: false,
  })
  expect((await grantAllocations()).items).toContainEqual(
    expect.objectContaining({ id: charity, approvedCents: '0', outstanding: 1 }),
  )
  expect(await decideGrant(reviewer, charge, replacement, 'cancel')).toBe(false)
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('1000')
})

test('one approval cannot pay two transfers even when the charge covers both', async () => {
  const charge = await settledCharge()
  const grantId = await approvedGrant(charge, 400, 'grant-transfer')
  const entry = { ...payment(charge), grantId }
  await expect(
    recordDeduction(admin, file(entry, { ...entry, eventReference: 'same-batch-payout' })),
  ).rejects.toThrow()
  const results = await Promise.allSettled([
    recordDeduction(admin, file(entry)),
    recordDeduction(admin, file({ ...entry, eventReference: 'another-transfer' })),
  ])
  expect(results.map(result => result.status).toSorted()).toEqual(['fulfilled', 'rejected'])
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    balanceCents: '600',
    payoutsCents: '400',
  })
  expect((await paymentOperations('settled')).items.find(item => item.id === charge)).toMatchObject(
    { availableCents: '600', grant: null },
  )
})

test('revoking a charity stops even a previously approved payout', async () => {
  const charge = await settledCharge()
  const grantId = await approvedGrant(charge, 400)
  await write(
    sql`/* revokeGrantBeneficiary */ DELETE FROM verified_charities WHERE charity_id = ${charity}`,
  )
  expect(await startGrantTransfer(admin, charge, grantId, 'transfer')).toBe(false)
  await write(sql`/* renewGrantBeneficiary */
    INSERT INTO verified_charities (charity_id,verified_by_id,verified_at)
    VALUES (${charity},${admin},now() + interval '1 second')
  `)
  expect(await startGrantTransfer(admin, charge, grantId, 'transfer')).toBe(false)
  expect(await decideGrant(admin, charge, grantId, 'cancel')).toBe(true)
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('1000')
})

test('unresolved refund evidence freezes a grant without spending funds', async () => {
  const charge = await settledCharge()
  const grantId = await approvedGrant(charge, 400)
  await write(
    sql`/* holdGrantCharge */ INSERT INTO payment_refund_reviews (charge_id, reason) VALUES (${charge},'ledger')`,
  )
  expect(await startGrantTransfer(admin, charge, grantId, 'transfer')).toBe(false)
  expect(await decideGrant(admin, charge, grantId, 'cancel')).toBe(true)
  expect(await requestGrant(admin, charge, 400, 'recheck')).toBeNull()
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('1000')
})

test('legacy payout references can replay but cannot authorize a new payout', async () => {
  const charge = await settledCharge()
  await write(sql`/* seedLegacyPayout */
    INSERT INTO payment_entries (charge_id,kind,usd_minor_units,event_reference)
    VALUES (${charge},'payout',400,'adjustment:grant-transfer')
  `)
  expect(await recordDeduction(admin, file(payment(charge)))).toMatchObject({
    inserted: 0,
    duplicates: 1,
  })
  const grantId = await approvedGrant(charge, 400, 'new-reservation')
  const unapproved = { ...payment(charge), eventReference: 'legacy-copy' }
  await expect(recordDeduction(admin, file(unapproved))).rejects.toThrow()
  await expect(
    recordDeduction(admin, file({ ...payment(charge), grantId }, unapproved)),
  ).rejects.toThrow()
  const report = await paymentAccounting(petition)
  expect(report?.checks).toMatchObject({
    matched: false,
    grantMismatches: 1,
    linkedGrantCents: '0',
  })
  expect(report?.charities[0]).toMatchObject({
    balanceCents: '600',
    payoutsCents: '400',
    linkedGrantCents: '0',
    grantMismatches: 1,
  })
})

test('an approval cannot fund another charity on the same petition', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 500)
  await pledgeCard(owner, card, petition, other, 500)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(2)
  const charge = await findCharge()
  const grantId = await approvedGrant(charge, 400)
  const target = (await paymentOperations('settled')).items.find(
    item => item.petitionId === petition && item.id !== charge,
  )
  if (!target) throw new Error('Expected a second settled donation')
  await expect(recordDeduction(admin, file({ ...payment(target.id), grantId }))).rejects.toThrow()
  expect((await paymentAccounting(petition))?.charities.map(row => row.balanceCents)).toEqual([
    '500',
    '500',
  ])
})

test('a fee between request and approval reduces the available amount before review', async () => {
  const chargeId = await settledCharge()
  const id = await requestGrant(admin, chargeId, 1000, 'verified-3')
  if (!id) throw new Error('Missing grant request')
  const fee = { chargeId, kind: 'fee', usdCents: 25, eventReference: 'fee-3' }
  await expect(recordDeduction(admin, file({ ...fee, grantId: id }))).rejects.toThrow(
    'Invalid grant identifier',
  )
  expect(await recordDeduction(admin, file(fee))).toMatchObject({ inserted: 1 })
  expect(await decideGrant(reviewer, chargeId, id, 'approve')).toBe(false)
  expect(await decideGrant(reviewer, chargeId, id, 'cancel')).toBe(true)
  const grantId = await approvedGrant(chargeId, 975, 'grant-transfer')
  const entry = { ...payment(chargeId), grantId, usdCents: 975 }
  expect(await recordDeduction(admin, file(entry))).toMatchObject({ inserted: 1 })
  const report = await paymentAccounting(petition)
  expect(report?.checks).toEqual({
    charityPledgedCents: '1000',
    charityBalanceCents: '0',
    ledgerBalanceCents: '0',
    payoutsCents: '975',
    linkedGrantCents: '975',
    grantMismatches: 0,
    matched: true,
  })
  expect(JSON.stringify(report)).not.toContain(grantId)
  expect(report?.charities[0]).toMatchObject({
    linkedGrantCents: '975',
    balanceCents: '0',
    feesCents: '25',
    payoutsCents: '975',
  })
})
