import { expect, test } from 'bun:test'
import { PDFDocument } from 'pdf-lib'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { decisions } from '../admin/audit.mts'
import { grantAllocations } from '../admin/allocations.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import { grantTransferRelease, releaseGrantTransfer } from './grant-transfer-release.mts'
import { startGrantTransfer } from './grants.mts'
import { recordDeduction } from './import.mts'

const { admin, reviewer, owner, petition, charity, dispatch, findCharge, approvedGrant, file } =
  collectionFixture()

async function reserve() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 900)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  const charge = await findCharge()
  const reference = Bun.randomUUIDv7()
  const grant = await approvedGrant(charge, 500, reference)
  const document = await PDFDocument.create()
  document.addPage().drawText('Transfer rejected. No funds moved.')
  const proof = {
    reference,
    reason: 'Returned by bank before execution',
    outcome: 'confirmed_unpaid',
    evidence: await document.saveAsBase64(),
  }
  const payout = () =>
    recordDeduction(
      admin,
      file({
        chargeId: charge,
        grantId: grant,
        kind: 'payout',
        usdCents: 500,
        eventReference: reference,
      }),
    )
  const release = (actor = admin, input: Record<string, unknown> = proof) =>
    releaseGrantTransfer(actor, charge, grant, input)
  return { charge, grant, proof, payout, release }
}

test('only confirmed unpaid reservations can be released once, keeping the evidence private and immutable', async () => {
  const { charge, grant, proof, payout, release } = await reserve()
  const invalid = [
    { outcome: 'pending' },
    { outcome: 'uncertain' },
    { reason: ' ' },
    { evidence: '' },
    { evidence: 'aGVsbG8=' },
    { evidence: Buffer.from('%PDF-1.4\ninvalid\n%%EOF').toString('base64') },
  ]
  const rejected = await Promise.all(invalid.map(change => release(admin, { ...proof, ...change })))
  expect(rejected).toEqual(invalid.map(() => 'invalid'))
  expect(await release(owner)).toBe('unavailable')
  expect(await release(admin, { ...proof, reference: 'wrong-bank-transfer' })).toBe('unavailable')
  expect(await grantTransferRelease(grant)).toBeUndefined()
  expect((await grantAllocations()).items).toMatchObject([
    { pendingCents: '500', payoutsCents: '0' },
  ])
  const attempts = await Promise.all([release(), release(), release(reviewer)])
  expect(attempts.toSorted()).toEqual(['released', 'unavailable', 'unavailable'])
  const winner = attempts[2] === 'released' ? reviewer : admin
  const audit = await grantTransferRelease(grant)
  expect(audit).toEqual({
    operatorId: winner,
    releasedAt: expect.any(Date),
    reason: proof.reason,
    reference: proof.reference,
    evidence: proof.evidence,
  })
  const events = (await decisions()).items.filter(event => event.subject === grant)
  expect(events.map(event => event.decision)).toEqual([
    'release_grant_transfer',
    'start_grant_transfer',
    'approve_grant',
    'request_grant',
  ])
  expect(events[0].actor).toBe(winner)
  expect(events[0].occurredAt).toEqual(audit?.releasedAt)
  expect(JSON.stringify(events)).not.toContain(proof.reason)
  await expect(
    write(
      sql`/* attemptReleaseChange */ UPDATE grant_transfer_releases SET reason='rewrite' WHERE event_id=${events[0].id}`,
    ),
  ).rejects.toThrow('append-only')
  await expect(
    write(
      sql`/* attemptReleaseDeletion */ DELETE FROM grant_transfer_releases WHERE event_id=${events[0].id}`,
    ),
  ).rejects.toThrow('append-only')
  await expect(payout()).rejects.toThrow('Unapproved grant allocation')
  const totals = await paymentAccounting(petition)
  expect(totals?.charities[0]).toMatchObject({ balanceCents: '900', payoutsCents: '0' })
  expect(JSON.stringify(totals)).not.toContain(proof.reference)
  expect((await grantAllocations()).items).toEqual([])
  const replacement = await approvedGrant(charge, 500)
  expect(await startGrantTransfer(admin, charge, replacement, proof.reference)).toBe(false)
  expect(await startGrantTransfer(admin, charge, replacement, Bun.randomUUIDv7())).toBe(true)
  expect(await release()).toBe('unavailable')
})

test('a payout permanently blocks release', async () => {
  const { grant, payout, release } = await reserve()
  expect(await payout()).toMatchObject({ inserted: 1 })
  expect(await release()).toBe('unavailable')
  expect(await grantTransferRelease(grant)).toBeUndefined()
  expect((await paymentAccounting(petition))?.charities[0].payoutsCents).toBe('500')
})

test('racing payout and release cannot both commit', async () => {
  const { grant, payout, release } = await reserve()
  const [payment, outcome] = await Promise.allSettled([payout(), release(reviewer)])
  const paid = payment.status === 'fulfilled'
  if (!paid) expect(payment.reason).toBeInstanceOf(Error)
  expect(outcome).toEqual({ status: 'fulfilled', value: paid ? 'unavailable' : 'released' })
  expect(Boolean(await grantTransferRelease(grant))).toBe(!paid)
  expect((await paymentAccounting(petition))?.charities[0].payoutsCents).toBe(paid ? '500' : '0')
})
