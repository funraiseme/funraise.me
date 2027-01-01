import { write } from '../../data-stores/psql/index.mts'
import sql from 'sql-template-strings'
import { registerStatement, reconcileStatements, statementChecks } from './statement-sweep.mts'
import { statementFits } from './statement-limit.mts'
import { expect, test, spyOn } from 'bun:test'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { paymentAccounting } from './accounting.mts'
import { attachCard } from './cards.mts'
import { collectionFixture } from './collection-fixture.mts'
import { recordDeduction } from './import.mts'
import { compareStatement } from './statement.mts'

const { admin, owner, charity, other, petition, dispatch, findCharge, file, approvedGrant } =
  collectionFixture()

async function settle() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1000)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(1)
  return findCharge()
}

test('a statement matches exact settlement and adjustment references and reports differences in both directions', async () => {
  const chargeId = await settle()
  const grantId = await approvedGrant(chargeId, 100, 'payout-1')
  const adjustments = [
    { chargeId, kind: 'refund', usdCents: 200, eventReference: 'credit-1' },
    { chargeId, kind: 'fee', usdCents: 50, eventReference: 'fee-1' },
    { chargeId, kind: 'dispute', usdCents: 10, eventReference: 'case-1' },
    { chargeId, kind: 'payout', usdCents: 100, eventReference: 'payout-1', grantId },
  ]
  const { digest } = await recordDeduction(admin, file(...adjustments))
  await recordDeduction(admin, file(adjustments[1]))
  const settlement = {
    charityId: charity,
    kind: 'settlement',
    usdCents: 1000,
    eventReference: `settlement:preview-${chargeId}`,
  }
  const entries = adjustments.map(({ kind, usdCents, eventReference }) => ({
    charityId: charity,
    kind,
    usdCents,
    eventReference: `adjustment:${eventReference}`,
  }))
  const before = await paymentAccounting(petition)
  expect(await compareStatement(petition, [...entries, settlement])).toEqual({
    matched: 5,
    discrepancies: [],
  })
  expect((await statementChecks(null)).rows).toContainEqual({
    post_id: petition,
    checkedAt: null,
    stale: false,
    mismatch: false,
  })
  using signal = spyOn(console, 'error').mockImplementation(() => {})
  await reconcileStatements(null)
  expect(signal).toHaveBeenCalledWith('Verified statement missing')
  signal.mockClear()
  const attested = await registerStatement(admin, petition, file(...entries, settlement))
  expect(attested.movements).toBe(5)
  expect(await reconcileStatements(null)).toBeNull()
  expect(signal).not.toHaveBeenCalled()
  expect((await paymentAccounting(petition))?.reconciliation?.mismatch).toBe(false)
  expect(await registerStatement(admin, petition, file(settlement, ...entries))).toEqual(attested)
  async function checkMissing(omitted: string) {
    await registerStatement(
      admin,
      petition,
      file(settlement, ...entries.filter(row => row.kind !== omitted)),
    )
    await reconcileStatements(null)
    expect(signal).toHaveBeenCalledWith('Verified statement discrepancy')
    signal.mockClear()
  }
  await checkMissing('fee')
  await checkMissing('dispute')
  await checkMissing('payout')
  const report = await compareStatement(petition, [
    settlement,
    entries[2],
    entries[3],
    { ...entries[0], charityId: other, kind: 'fee', usdCents: 210 },
    { ...entries[1], eventReference: 'adjustment:fee-2' },
  ])
  expect(report).toEqual({
    matched: 3,
    discrepancies: [
      {
        eventReference: 'adjustment:credit-1',
        chargeId,
        sourceDigest: digest,
        issues: ['amount', 'kind', 'beneficiary'],
        statement: { charityId: other, kind: 'fee', usdCents: 210 },
        ledger: { charityId: charity, kind: 'refund', usdCents: 200 },
      },
      {
        eventReference: 'adjustment:fee-1',
        chargeId,
        sourceDigest: digest,
        issues: ['unexpected'],
        statement: null,
        ledger: { charityId: charity, kind: 'fee', usdCents: 50 },
      },
      {
        eventReference: 'adjustment:fee-2',
        chargeId: null,
        sourceDigest: null,
        issues: ['missing'],
        ledger: null,
        statement: { charityId: charity, kind: 'fee', usdCents: 50 },
      },
    ],
  })
  const after = await paymentAccounting(petition)
  if (!before) throw new Error('Missing ledger')
  expect(before.reconciliation).toBeNull()
  expect(after).toEqual({
    ...before,
    reconciliation: {
      mismatch: true,
      stale: false,
      sourceAt: expect.any(Date),
      recordedAt: expect.any(Date),
    },
  })
  expect(JSON.stringify(after)).not.toContain(admin)
  expect(JSON.stringify(after)).not.toContain(attested.digest)
  expect(JSON.stringify(before)).not.toContain(digest)
  expect(JSON.stringify(before)).not.toContain(chargeId)
})

test('comparison pages a full ledger and rejects changes between pages', async () => {
  const chargeId = await settle()
  const fees = Array.from({ length: 250 }, (_, i) => ({
    chargeId,
    kind: 'fee',
    usdCents: 1,
    eventReference: `fee-${i}`,
  }))
  await recordDeduction(admin, file(...fees))
  const report = await compareStatement(petition, [])
  if (typeof report === 'string' || !('nextCursor' in report))
    throw new Error('Expected a second page')
  expect(report.totalDiscrepancies).toBe(251)
  expect(report.discrepancies).toHaveLength(250)
  const cursor = report.nextCursor
  expect(await compareStatement(petition, [], cursor)).toMatchObject({
    totalDiscrepancies: 251,
    nextCursor: null,
    discrepancies: [
      { eventReference: `settlement:preview-${chargeId}`, chargeId, sourceDigest: null },
    ],
  })
  const rows = Array.from({ length: 600 }, (_, i) => ({
    charityId: charity,
    kind: 'fee',
    usdCents: 1,
    eventReference: `adjustment:fee-${i}`,
  }))
  expect(await compareStatement(petition, rows)).toMatchObject({
    matched: 250,
    totalDiscrepancies: 351,
  })
  expect(await compareStatement(petition, [...rows, rows[0]])).toBe('invalid')
  expect(await compareStatement(petition, rows, cursor)).toBe('stale')
  await recordDeduction(admin, file({ ...fees[0], eventReference: 'later' }))
  expect(await compareStatement(petition, [], cursor)).toBe('stale')
})

test('the statement size limit includes the ten thousandth movement', () => {
  expect(statementFits(10_000)).toBe(true)
  expect(statementFits(10_001)).toBe(false)
})

test('only an authorized normalized statement can renew a stale comparison target', async () => {
  const empty = file()
  const invalid = file({ card: 'not allowed' })
  await expect(registerStatement(owner, petition, empty)).rejects.toThrow()
  await expect(registerStatement(admin, charity, empty)).rejects.toThrow()
  await expect(registerStatement(admin, petition, invalid)).rejects.toThrow()
  await expect(registerStatement(admin, 'unknown', empty)).rejects.toThrow()
  expect((await registerStatement(admin, petition, empty)).movements).toBe(0)
  using signal = spyOn(console, 'error').mockImplementation(() => {})
  await reconcileStatements(null)
  expect(signal).not.toHaveBeenCalled()
  await write(sql`/* ageStatement */
    UPDATE verified_statements SET verified_at = now() - interval '25 hours' WHERE post_id = ${petition}
  `)
  await reconcileStatements(petition)
  expect(signal).not.toHaveBeenCalled()
  await reconcileStatements(null)
  expect(signal.mock.calls).toEqual([['Verified statement unavailable']])
})

test('source cutoffs survive replay and concurrent workers preserve discrepancy history', async () => {
  const cutoff = new Date(Date.now() - 26 * 3600000)
  const bad = file({
    charityId: charity,
    kind: 'fee',
    usdCents: 1,
    eventReference: 'adjustment:missing',
  })
  await registerStatement(admin, petition, bad, cutoff)
  await registerStatement(admin, petition, bad, cutoff)
  await expect(registerStatement(admin, petition, file(), cutoff)).rejects.toThrow()
  await expect(registerStatement(admin, petition, file(), new Date(0))).rejects.toThrow()
  await expect(
    registerStatement(admin, petition, file(), new Date(Date.now() + 3600000)),
  ).rejects.toThrow()
  expect((await statementChecks(null)).rows).toContainEqual({
    post_id: petition,
    checkedAt: cutoff,
    stale: true,
    mismatch: true,
  })
  using signal = spyOn(console, 'error').mockImplementation(() => {})
  await Promise.all([reconcileStatements(null), reconcileStatements(null)])
  expect(signal).toHaveBeenCalledWith('Verified statement discrepancy')
  await registerStatement(admin, petition, file())
  await reconcileStatements(null)
  const { rows } = await write<{ result: string }>(sql`/* checkStatementHistory */
    SELECT CASE WHEN has_mismatch THEN 'mismatch' WHEN NOT has_mismatch THEN 'matched' ELSE 'registered' END AS result FROM statement_events WHERE record_key=${petition} ORDER BY id DESC LIMIT 5
  `)
  expect(rows.toReversed().map(row => row.result)).toEqual([
    'registered',
    'registered',
    'mismatch',
    'registered',
    'matched',
  ])
})
