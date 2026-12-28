import { statementFits } from './statement-limit.mts'
import { write } from '../../data-stores/psql/index.mts'
import sql from 'sql-template-strings'
import { createHash } from 'node:crypto'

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

function differences(expected: Movement | null, actual: Movement | null): Issue[] {
  if (!actual) return ['missing']
  if (!expected) return ['unexpected']
  const issues: Issue[] = []
  if (expected.usdCents !== actual.usdCents) issues.push('amount')
  if (expected.kind !== actual.kind) issues.push('kind')
  if (expected.charityId !== actual.charityId) issues.push('beneficiary')
  return issues
}

export async function compareStatement(petitionId: string, entries: unknown, cursor?: unknown) {
  const statement = parseStatement(entries)
  if (!statement) return 'invalid'
  if (
    cursor !== undefined &&
    (typeof cursor !== 'string' ||
      !/^[a-f0-9]{64}:/u.test(cursor) ||
      !reference.test(cursor.slice(65)))
  )
    return 'invalid'
  const after = typeof cursor === 'string' ? cursor.slice(65) : ''
  const serialized = JSON.stringify(
    Array.from(statement, ([event_reference, movement]) => ({
      event_reference,
      kind: movement.kind,
      charity_id: movement.charityId,
      cents: movement.usdCents,
    })),
  )
  const rows = await statementPage(petitionId, serialized, after)
  const totals = rows[0]
  if (!totals) return 'unknown'
  if (totals.unsupported) return 'unsupported'
  // Entries are append-only. A new movement invalidates the earlier snapshot.
  const continuation = (key: string) => {
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([petitionId, serialized, totals.ledgerCount, key]))
      .digest('hex')
    return `${fingerprint}:${key}`
  }
  if (after && cursor !== continuation(after)) return 'stale'
  const discrepancies: Difference[] = []
  for (const { eventReference, kind, charityId, cents } of rows.slice(0, 250)) {
    if (eventReference === null) continue
    const expected = statement.get(eventReference) ?? null
    const actual = kind === null ? null : { kind, charityId, usdCents: Number(cents) }
    discrepancies.push({
      eventReference,
      issues: differences(expected, actual),
      statement: expected,
      ledger: actual,
    })
  }
  const report = { matched: totals.matched, discrepancies }
  if (totals.total <= 250) return report
  const last = discrepancies.at(-1)
  return {
    ...report,
    totalDiscrepancies: totals.total,
    nextCursor: rows.length > 250 && last ? continuation(last.eventReference) : null,
  }
}

type Row = {
  eventReference: string | null
  matched: number
  total: number
  unsupported: boolean | null
  ledgerCount: string
  kind: string | null
  charityId: string
  cents: string
}

// One snapshot covers both totals and the keyset page. A petition without
// differences still returns totals, while an unknown petition returns no row.
async function statementPage(petitionId: string, entries: string, after: string) {
  const { rows } = await write<Row>(sql`/* statementLedger */
    WITH expected AS (
      SELECT * FROM jsonb_to_recordset(${entries}::jsonb)
        AS input(event_reference text, kind text, charity_id uuid, cents bigint)
    ), actual AS (
      SELECT e.event_reference, e.kind::text AS kind, c.charity_id, e.usd_minor_units AS cents
      FROM payment_entries AS e JOIN payment_charges AS c ON c.id = e.charge_id
      WHERE c.petition_id = ${petitionId}
    ), compared AS (
      SELECT event_reference, a.kind, a.charity_id, a.cents,
        (x.kind = a.kind AND x.charity_id = a.charity_id AND x.cents = a.cents) AS same
      FROM expected AS x FULL JOIN actual AS a USING (event_reference)
    ), totals AS (
      SELECT count(*) FILTER (WHERE same)::int AS matched,
        count(*) FILTER (WHERE same IS NOT TRUE)::int AS total,
        count(kind)::text AS "ledgerCount",
        bool_or(cents > 9007199254740991 OR event_reference !~ ${reference.source}) AS unsupported
      FROM compared
    ), page AS (
      SELECT event_reference, kind, charity_id, cents FROM compared
      WHERE same IS NOT TRUE AND event_reference COLLATE "C" > ${after}
      ORDER BY event_reference COLLATE "C" LIMIT 251
    )
    SELECT totals.*, page.event_reference AS "eventReference", page.kind,
      page.charity_id AS "charityId", page.cents::text AS cents
    FROM totals LEFT JOIN page ON TRUE
    WHERE EXISTS (SELECT 1 FROM posts WHERE id = ${petitionId} AND type = 'petition')
    ORDER BY page.event_reference COLLATE "C" LIMIT 251
  `)
  return rows
}
