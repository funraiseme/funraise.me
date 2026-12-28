import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pledgeHistory } from '../backend/services/accounts/pledges.mts'
import { paymentAccounting } from '../backend/services/payments/accounting.mts'
import { attachCard } from '../backend/services/payments/cards.mts'
import { collectionFixture } from '../backend/services/payments/collection-fixture.mts'
import { approveCompletion } from '../backend/services/petitions/completion.mts'
import { pledgeCard } from '../backend/services/petitions/pledge.mts'

const { admin, owner, charity, petition, dispatch, findCharge, file } = collectionFixture()

async function importReport(operator: string, path: string, verified: boolean) {
  const child = Bun.spawn(
    [
      './dist/import-payments',
      '--admin-id',
      operator,
      '--file',
      path,
      ...(verified ? ['--verified'] : []),
    ],
    { stdout: 'pipe', stderr: 'pipe' },
  )
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code, stdout, stderr }
}

test('compiled importer requires admin verification and records simultaneous replays once', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 2000)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  const chargeId = await findCharge()
  using folder = mkdtempDisposableSync(join(tmpdir(), 'funraise-import-'))
  const path = join(folder.path, 'report.json')
  const payout = { chargeId, kind: 'payout', usdCents: 1700, eventReference: 'preview-payout' }
  const refund = { chargeId, kind: 'refund', usdCents: 300, eventReference: 'preview-refund' }
  const report = file(payout, refund)
  writeFileSync(path, report)
  const digest = createHash('sha256').update(report).digest('hex')

  for (const denied of [
    await importReport(admin, path, false),
    await importReport(owner, path, true),
  ]) {
    expect(denied.code).toBe(1)
    expect(denied.stdout).toBe('')
    expect(denied.stderr).toStartWith('Import failed.')
    expect(denied.stderr).not.toContain(chargeId)
  }
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('2000')
  const receipts = await Promise.all([
    importReport(admin, path, true),
    importReport(admin, path, true),
  ])
  for (const receipt of receipts) {
    expect(receipt.code).toBe(0)
    expect(receipt.stderr).toBe('')
  }
  expect(receipts.map(receipt => JSON.parse(receipt.stdout))).toEqual(
    expect.arrayContaining([
      { digest, inserted: 2, duplicates: 0 },
      { digest, inserted: 0, duplicates: 2 },
    ]),
  )
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    charityId: charity,
    settledCents: '2000',
    payoutsCents: '1700',
    refundsCents: '300',
    balanceCents: '0',
  })

  const dispute = { chargeId, kind: 'dispute', usdCents: 75, eventReference: 'preview-dispute' }
  writeFileSync(path, file(dispute, { ...payout, eventReference: 'preview-overdraft' }))
  expect((await importReport(admin, path, true)).code).toBe(1)
  writeFileSync(path, file(dispute))
  const late = await importReport(admin, path, true)
  expect(late.code).toBe(0)
  expect(JSON.parse(late.stdout)).toMatchObject({ inserted: 1, duplicates: 0 })
  expect((await paymentAccounting(petition))?.charities[0]).toMatchObject({
    disputesCents: '75',
    payoutsCents: '1700',
    balanceCents: '-75',
  })
  expect((await pledgeHistory(owner)).pledges).toMatchObject([
    {
      petitionId: petition,
      charityId: charity,
      pledgedCents: '2000',
      refundedCents: '300',
      status: 'settled',
    },
  ])
})
