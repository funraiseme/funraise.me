import { expect, test } from 'bun:test'
import { statementLines, statementFingerprint } from './statement-stream.mts'
import { InvalidBatch } from './adjustments.mts'
import { createHash } from 'node:crypto'

const charityId = '019d0300-0000-7000-8000-000000000003'
function movement(i: number) {
  return JSON.stringify({
    eventReference: `adjustment:${String(i).padStart(5, '0')}`,
    charityId,
    kind: 'fee',
    usdCents: 1,
  })
}

test('the ordered stream matches the canonical PostgreSQL representation across chunks', async () => {
  const expected = createHash('sha256')
    .update(
      `[["adjustment:00001", "fee", "${charityId}", 1], ["adjustment:00002", "fee", "${charityId}", 1]]`,
    )
    .digest('hex')
  const report = await statementFingerprint(
    statementLines(new Blob([movement(1), '\n', movement(2)])),
    2,
  )
  expect(report).toEqual({ movements: 2, digest: expected })
})

test('ordered input rejects invalid fields, excessive lines, inconsistent counts and duplicate keys', async () => {
  const invalid = ['{}', `${movement(1)}\n${movement(1)}`, movement(1), `${' '.repeat(1025)}\n`]
  await Promise.all(
    invalid.map(async value => {
      await expect(
        statementFingerprint(statementLines(new Blob([value])), 2),
      ).rejects.toBeInstanceOf(InvalidBatch)
    }),
  )
  await expect(
    statementFingerprint(statementLines(new Blob([' '.repeat(1025)])), 1),
  ).rejects.toThrow()
  expect(
    (await statementFingerprint(statementLines(new Blob([movement(1), '\n'])), 1)).movements,
  ).toBe(1)
})
