import { expect, test } from 'bun:test'
import { collectionFixture } from '../payments/collection-fixture.mts'
import { attachCard } from '../payments/cards.mts'
import { recordDeduction } from '../payments/import.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { petitionProgress } from '../petitions/progress.mts'
import { pledgeUpdates } from './pledge-updates.mts'
const { admin, owner, charity, other, petition, dispatch, findCharge, file, approvedGrant } =
  collectionFixture()

test('progress counts each supporter once and private financial notices reflect ledger movements', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1000)
  await pledgeCard(owner, card, petition, other, 500)
  expect(await pledgeUpdates(owner)).toEqual({ updates: [], nextUpdateCursor: null })
  expect(await petitionProgress(petition)).toMatchObject({
    supporters: '1',
    approved: null,
    granted: null,
  })
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(2)
  const chargeId = await findCharge()
  const grantId = await approvedGrant(chargeId, 100, 'payout-1')
  await recordDeduction(
    admin,
    file(
      { chargeId, kind: 'refund', usdCents: 200, eventReference: 'credit-1' },
      { chargeId, kind: 'payout', usdCents: 100, eventReference: 'payout-1', grantId },
    ),
  )
  const { updates } = await pledgeUpdates(owner)
  expect(updates.map(row => row.kind).toSorted()).toEqual([
    'approved',
    'approved',
    'payout',
    'refund',
    'settlement',
    'settlement',
  ])
  expect(updates.find(row => row.kind === 'refund')?.cents).toBe('200')
  expect((await pledgeUpdates(admin)).updates).toEqual([])
  expect(await petitionProgress(petition)).toMatchObject({
    supporters: '1',
    approved: expect.any(Date),
    settled: expect.any(Date),
    granted: expect.any(Date),
  })
})

test('a tied batch of credits crosses the activity cursor without repeating or exposing another donor’s entries', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1000)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  const chargeId = await findCharge()
  await recordDeduction(
    admin,
    file(
      ...Array.from({ length: 21 }, (_, i) => ({
        chargeId,
        kind: 'refund',
        usdCents: 1,
        eventReference: `private-credit-${i}`,
      })),
    ),
  )
  const first = await pledgeUpdates(owner)
  expect(first.updates).toHaveLength(20)
  if (!first.nextUpdateCursor) throw new Error('Expected the second activity page')
  const next = await pledgeUpdates(owner, first.nextUpdateCursor)
  expect(next.nextUpdateCursor).toBeNull()
  expect(next.updates.map(row => row.kind)).toEqual(['refund', 'settlement', 'approved'])
  expect(new Set([...first.updates, ...next.updates].map(row => row.key)).size).toBe(23)
  expect(JSON.stringify(first)).not.toContain('private-credit')
  expect((await pledgeUpdates(admin, first.nextUpdateCursor)).updates).toEqual([])
})
