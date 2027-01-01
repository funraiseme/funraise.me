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

const { admin, approvedGrant, owner, charity, petition, dispatch, findCharge, file } =
  collectionFixture()

async function importReport(
  operator: string,
  path: string,
  verified: boolean,
  dryRun = false,
  statementFor?: string,
  count?: string,
) {
  const child = Bun.spawn(
    [
      './dist/import-payments',
      '--admin-id',
      operator,
      '--file',
      path,
      ...(dryRun ? ['--dry-run'] : []),
      ...(statementFor !== undefined
        ? ['--statement-for', statementFor, '--source-at', new Date().toISOString()]
        : []),
      ...(count ? ['--ordered-count', count] : []),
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

async function prepareReport(path: string) {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 2000)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  const chargeId = await findCharge()
  const payout = {
    chargeId,
    grantId: await approvedGrant(chargeId, 1700, 'preview-payout'),
    kind: 'payout',
    usdCents: 1700,
    eventReference: 'preview-payout',
  }
  const refund = { chargeId, kind: 'refund', usdCents: 300, eventReference: 'preview-refund' }
  const report = file(payout, refund)
  writeFileSync(path, report)
  return { chargeId, payout, digest: createHash('sha256').update(report).digest('hex') }
}

test('compiled importer requires admin verification before recording a grant', async () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), 'funraise-import-'))
  const path = join(folder.path, 'report.json')
  const { chargeId } = await prepareReport(path)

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
})

test('compiled importer records simultaneous replays once and retains late disputes', async () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), 'funraise-import-'))
  const path = join(folder.path, 'report.json')
  const { chargeId, payout, digest } = await prepareReport(path)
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

test('large batches validate, roll back dry runs, and commit once without exposing private inputs', async () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), 'funraise-import-'))
  const path = join(folder.path, 'report.json')
  const { chargeId } = await prepareReport(path)
  const fees = Array.from({ length: 600 }, (_, i) => ({
    chargeId,
    kind: 'fee',
    eventReference: `fee-${i}`,
    usdCents: 1,
  }))
  writeFileSync(path, file(...fees, fees[0], { chargeId }))
  const invalid = await importReport(admin, path, true, true)
  expect(invalid.code).toBe(1)
  expect(invalid.stderr).toContain('"row":601')
  expect(invalid.stderr).toContain('"row":602')
  expect(invalid.stderr).not.toContain(chargeId)
  writeFileSync(path, file(...fees))
  const preview = await importReport(admin, path, true, true)
  expect(preview.code).toBe(0)
  expect(JSON.parse(preview.stdout)).toMatchObject({
    dryRun: true,
    wouldInsert: 600,
    duplicates: 0,
  })
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('2000')
  const applied = await importReport(admin, path, true)
  expect(JSON.parse(applied.stdout)).toMatchObject({ inserted: 600, duplicates: 0 })
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('1400')
})

test('verified statement mode registers only a digest without importing the movements', async () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), 'funraise-import-'))
  const path = join(folder.path, 'statement.json')
  const { chargeId } = await prepareReport(path)
  writeFileSync(
    path,
    file({
      charityId: charity,
      kind: 'settlement',
      usdCents: 2000,
      eventReference: `settlement:preview-${chargeId}`,
    }),
  )
  const receipt = await importReport(admin, path, true, false, petition)
  expect(receipt.code).toBe(0)
  expect(JSON.parse(receipt.stdout)).toEqual({
    digest: expect.stringMatching(/^[a-f0-9]{64}$/u),
    movements: 1,
  })
  expect((await importReport(admin, path, true, true, petition)).code).toBe(1)
  expect((await importReport(owner, path, true, false, petition)).code).toBe(1)
  const movement = {
    charityId: charity,
    kind: 'fee',
    usdCents: 12,
    eventReference: 'adjustment:example',
  }
  writeFileSync(
    path,
    file(movement, movement, { ...movement, notes: 'private' }, ...Array(30).fill(null)),
  )
  const rejected = await importReport(admin, path, true, false, petition)
  expect(rejected.code).toBe(1)
  expect(rejected.stdout).toBe('')
  expect(rejected.stderr).not.toContain('private')
  expect(rejected.stderr).not.toContain(movement.eventReference)
  const diagnostics = JSON.parse(rejected.stderr.split('\n')[0])
  expect(diagnostics.problems).toHaveLength(25)
  expect(diagnostics.problems[0]).toEqual({ row: 2, reason: 'duplicate-reference' })
  expect(diagnostics.problems[1]).toEqual({ row: 3, reason: 'statement-fields' })
  expect((await paymentAccounting(petition))?.charities[0].balanceCents).toBe('2000')
})

const row = (id: string) =>
  JSON.stringify({
    charityId: charity,
    kind: 'fee',
    usdCents: 1,
    eventReference: `adjustment:external-${id}`,
  })

test('ordered statements reject truncated, duplicate and out-of-order rows without exposing references', async () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), 'funraise-ordered-'))
  const path = join(folder.path, 'statement.ndjson')
  writeFileSync(path, `${row('a')}\n${row('b')}`)
  const receipt = await importReport(admin, path, true, false, petition, '2')
  expect(receipt.code).toBe(0)
  expect(JSON.parse(receipt.stdout).movements).toBe(2)
  const cases = [
    [row('a')],
    [row('a'), row('a')],
    [row('b'), row('a')],
    [row('a'), row('b'), row('c')],
  ]
  await Promise.all(
    cases.map(async (input, index) => {
      const casePath = join(folder.path, `case-${index}.ndjson`)
      writeFileSync(casePath, `${input.join('\n')}\n`)
      const rejected = await importReport(admin, casePath, true, false, petition, '2')
      expect(rejected.code).toBe(1)
      expect(rejected.stderr).not.toContain('external-')
    }),
  )
})
