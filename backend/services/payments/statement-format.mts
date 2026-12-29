import { statementFits } from './statement-limit.mts'

const kinds = new Set(['settlement', 'fee', 'refund', 'dispute', 'payout'])
export const reference =
  /^(?:settlement:[a-zA-Z0-9_-]{1,128}|adjustment:[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127})$/u
const charity = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu

export type Movement = { charityId: string; kind: string; usdCents: number }
export function parseStatement(entries: unknown) {
  if (!Array.isArray(entries) || !statementFits(entries.length)) return null
  const statement = new Map<string, Movement>()
  for (const entry of entries as unknown[]) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Object.keys(entry).length !== 4 ||
      !('eventReference' in entry) ||
      !('kind' in entry) ||
      !('charityId' in entry) ||
      !('usdCents' in entry)
    )
      return null
    const { eventReference, kind, charityId, usdCents } = entry
    if (
      typeof eventReference !== 'string' ||
      !reference.test(eventReference) ||
      statement.has(eventReference) ||
      typeof kind !== 'string' ||
      !kinds.has(kind) ||
      typeof charityId !== 'string' ||
      !charity.test(charityId) ||
      typeof usdCents !== 'number' ||
      !Number.isSafeInteger(usdCents) ||
      usdCents <= 0
    )
      return null
    statement.set(eventReference, { kind, charityId: charityId.toLowerCase(), usdCents })
  }
  return statement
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
