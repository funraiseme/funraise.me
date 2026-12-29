import { statementFits } from './statement-limit.mts'
import { InvalidBatch } from './adjustments.mts'

const kinds = new Set(['settlement', 'fee', 'refund', 'dispute', 'payout'])
export const reference =
  /^(?:settlement:[a-zA-Z0-9_-]{1,128}|adjustment:[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127})$/u
const charity = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu

export type Movement = { charityId: string; kind: string; usdCents: number }
export function parseStatement(entries: unknown) {
  if (!Array.isArray(entries) || !statementFits(entries.length))
    return new InvalidBatch([{ row: 0, reason: 'batch-size' }])
  const statement = new Map<string, Movement>()
  const problems: InvalidBatch['problems'] = []
  for (const [index, entry] of (entries as unknown[]).entries()) {
    if (problems.length === 25) break
    const row = index + 1
    if (
      !entry ||
      typeof entry !== 'object' ||
      Object.keys(entry).length !== 4 ||
      !('eventReference' in entry) ||
      !('kind' in entry) ||
      !('charityId' in entry) ||
      !('usdCents' in entry)
    ) {
      problems.push({ row, reason: 'statement-fields' })
      continue
    }
    const { eventReference, kind, charityId, usdCents } = entry
    if (typeof eventReference !== 'string' || !reference.test(eventReference))
      problems.push({ row, reason: 'invalid-reference' })
    else if (statement.has(eventReference)) problems.push({ row, reason: 'duplicate-reference' })
    else if (typeof kind !== 'string' || !kinds.has(kind))
      problems.push({ row, reason: 'invalid-kind' })
    else if (typeof charityId !== 'string' || !charity.test(charityId))
      problems.push({ row, reason: 'invalid-charity' })
    else if (typeof usdCents !== 'number' || !Number.isSafeInteger(usdCents) || usdCents <= 0)
      problems.push({ row, reason: 'invalid-cents' })
    else statement.set(eventReference, { kind, charityId: charityId.toLowerCase(), usdCents })
  }
  return problems.length ? new InvalidBatch(problems) : statement
}

export function serializeStatement(statement: Map<string, Movement>) {
  return JSON.stringify(
    Array.from(statement, ([event_reference, movement]) => ({
      event_reference,
      kind: movement.kind,
      charity_id: movement.charityId,
      cents: movement.usdCents,
    })),
  )
}
