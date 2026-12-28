export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu
const kinds = new Set(['fee', 'refund', 'dispute', 'payout'])
const allowed = new Set(['chargeId', 'kind', 'usdCents', 'eventReference', 'grantId'])

class InvalidGrant extends Error {}

function adjustment(row: unknown) {
  if (
    !row ||
    typeof row !== 'object' ||
    Object.keys(row).some(key => !allowed.has(key)) ||
    !('chargeId' in row) ||
    !('kind' in row) ||
    !('usdCents' in row) ||
    !('eventReference' in row)
  ) {
    throw new Error('Unexpected adjustment fields')
  }
  const { chargeId, kind, usdCents, eventReference } = row
  if (
    typeof chargeId !== 'string' ||
    !uuid.test(chargeId) ||
    typeof kind !== 'string' ||
    !kinds.has(kind) ||
    typeof usdCents !== 'number' ||
    !Number.isSafeInteger(usdCents) ||
    usdCents <= 0 ||
    typeof eventReference !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(eventReference)
  ) {
    throw new Error('Invalid adjustment')
  }
  const grant = 'grantId' in row ? row.grantId : undefined
  if (grant !== undefined && (kind !== 'payout' || typeof grant !== 'string' || !uuid.test(grant)))
    throw new InvalidGrant()
  return {
    grant_id: grant,
    charge_id: chargeId.toLowerCase(),
    kind,
    usd_minor_units: usdCents,
    event_reference: `adjustment:${eventReference}`,
  }
}

export class InvalidBatch extends Error {
  readonly problems: { row: number; reason: string }[]
  constructor(problems: InvalidBatch['problems']) {
    super(
      problems[0]?.reason === 'invalid-grant' ? 'Invalid grant identifier' : 'Invalid adjustments',
    )
    this.problems = problems
  }
}

export function parseBatch(parsed: unknown) {
  if (!Array.isArray(parsed) || !parsed.length || parsed.length > 10_000)
    throw new InvalidBatch([{ row: 0, reason: 'batch-size' }])
  const seen = new Set<string>()
  const problems: InvalidBatch['problems'] = []
  const entries: ReturnType<typeof adjustment>[] = []
  for (const [index, value] of parsed.entries()) {
    try {
      const entry = adjustment(value)
      if (seen.has(entry.event_reference))
        problems.push({ row: index + 1, reason: 'duplicate-reference' })
      else entries.push(entry)
      seen.add(entry.event_reference)
    } catch (err) {
      problems.push({
        row: index + 1,
        reason: err instanceof InvalidGrant ? 'invalid-grant' : 'invalid-adjustment',
      })
    }
    if (problems.length === 25) break
  }
  if (problems.length) throw new InvalidBatch(problems)
  return entries
}
