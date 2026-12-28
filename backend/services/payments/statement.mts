import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

const limit = 250
const kinds = new Set(['settlement', 'fee', 'refund', 'dispute', 'payout'])
const reference =
  /^(?:settlement:[a-zA-Z0-9_-]{1,128}|adjustment:[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127})$/u
const charity = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu

type Movement = { charityId: string; kind: string; usdCents: number }
type Issue = 'missing' | 'unexpected' | 'amount' | 'kind' | 'beneficiary'
type Difference = {
  eventReference: string
  issues: Issue[]
  statement: Movement | null
  ledger: Movement | null
}

function parseStatement(entries: unknown) {
  if (!Array.isArray(entries) || entries.length > limit) return null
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

function differences(expected: Movement | null, actual: Movement | null): Issue[] {
  if (!actual) return ['missing']
  if (!expected) return ['unexpected']
  const issues: Issue[] = []
  if (expected.usdCents !== actual.usdCents) issues.push('amount')
  if (expected.kind !== actual.kind) issues.push('kind')
  if (expected.charityId !== actual.charityId) issues.push('beneficiary')
  return issues
}

export async function compareStatement(petitionId: string, entries: unknown) {
  const statement = parseStatement(entries)
  if (!statement) return 'invalid'
  // A petition with no ledger yields a single null row. The extra row detects overflow.
  const { rows } = await write<{
    eventReference: string | null
    kind: string
    charityId: string
    cents: string
  }>(sql`/* statementLedger */
    SELECT e.event_reference AS "eventReference", e.kind, c.charity_id AS "charityId", e.usd_minor_units::text AS cents
    FROM posts AS p
    LEFT JOIN (payment_charges AS c JOIN payment_entries AS e ON e.charge_id = c.id)
      ON c.petition_id = p.id
    WHERE p.id = ${petitionId} AND p.type = 'petition'
    LIMIT 251
  `)
  if (!rows.length) return 'unknown'
  if (rows.length > limit) return 'oversized'
  const ledger = new Map<string, Movement>()
  for (const { eventReference, kind, charityId, cents } of rows) {
    if (eventReference === null) continue
    const usdCents = Number(cents)
    if (!Number.isSafeInteger(usdCents) || !reference.test(eventReference)) return 'unsupported'
    ledger.set(eventReference, { kind, charityId, usdCents })
  }

  const discrepancies: Difference[] = []
  const references = new Set([...statement.keys(), ...ledger.keys()])
  for (const eventReference of [...references].toSorted()) {
    const expected = statement.get(eventReference) ?? null
    const actual = ledger.get(eventReference) ?? null
    const issues = differences(expected, actual)
    if (issues.length)
      discrepancies.push({ eventReference, issues, statement: expected, ledger: actual })
  }
  return { matched: references.size - discrepancies.length, discrepancies }
}
