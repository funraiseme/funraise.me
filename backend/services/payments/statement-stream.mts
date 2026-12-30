import { createHash } from 'node:crypto'
import { InvalidBatch } from './adjustments.mts'
import { parseStatement } from './statement-format.mts'

// PostgreSQL jsonb array text. Validated references and kinds contain no escapes.
// Preserve every existing single-page fingerprint, including the empty report.
export async function statementFingerprint(lines: AsyncIterable<string>, expected: number) {
  const page = createHash('sha256').update('[')
  let previous = ''
  let movements = 0
  for await (const line of lines) {
    const row = movements + 1
    if (line.length > 1024 || row > expected)
      throw new InvalidBatch([{ row, reason: 'statement-size' }])
    const entry: unknown = JSON.parse(line)
    const parsed = parseStatement([entry])
    if (parsed instanceof InvalidBatch)
      throw new InvalidBatch([{ row, reason: parsed.problems[0].reason }])
    for (const [key, movement] of parsed) {
      if (key <= previous) throw new InvalidBatch([{ row, reason: 'statement-order' }])
      previous = key
      if (movements) page.update(', ')
      page.update(`["${key}", "${movement.kind}", "${movement.charityId}", ${movement.usdCents}]`)
      movements++
    }
  }
  if (movements !== expected || !movements)
    throw new InvalidBatch([{ row: 0, reason: 'statement-size' }])
  return { movements, digest: page.update(']').digest('hex') }
}

export async function* statementLines(file: Blob) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let partial = ''
  for await (const chunk of file.stream()) {
    const lines = (partial + decoder.decode(chunk, { stream: true })).split('\n')
    partial = lines.pop() ?? ''
    if (partial.length > 1024) throw new Error('Oversized statement row')
    yield* lines
  }
  partial += decoder.decode()
  if (partial) yield partial
}
