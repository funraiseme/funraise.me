import { expect, test } from 'bun:test'
import { creatorBreakdown } from './creator-breakdown.mts'

test('creator charity pages retain complete totals for interleaved beneficiaries', () => {
  const ids = Array.from({ length: 33 }, () => Bun.randomUUIDv7()).toSorted()
  function read(cursor?: string) {
    const breakdown = creatorBreakdown(cursor)
    for (const charity of [...ids, ...ids.toReversed()]) {
      breakdown.record({
        charity,
        recipient: 'Community aid',
        month: '2000-01',
        pledged: '120',
        settled: '120',
      })
    }
    return breakdown.results()
  }
  const first = read()
  expect(first.charities.map(row => row.id)).toEqual(ids.toReversed().slice(0, 30))
  expect(first.nextCharityCursor).toBe(ids[3])
  const last = read(first.nextCharityCursor ?? undefined)
  expect(last.charities.map(row => row.id)).toEqual(ids.toReversed().slice(30))
  expect(last.nextCharityCursor).toBeNull()
  for (const result of [first, last]) {
    expect(result.settledCents).toBe('7920')
    expect(result.months.every(month => month.pledges === 0)).toBeTrue()
    for (const row of result.charities)
      expect(row).toMatchObject({
        pledges: 2,
        settledPledges: 2,
        pledgedCents: '240',
        settledCents: '240',
      })
  }
})
