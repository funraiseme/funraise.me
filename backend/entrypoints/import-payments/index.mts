import { statementFingerprint, statementLines } from '../../services/payments/statement-stream.mts'
import { attestStatement, registerStatement } from '../../services/payments/statement-sweep.mts'
import { InvalidBatch } from '../../services/payments/adjustments.mts'
import { readFile, stat } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { psql } from '../../data-stores/psql/index.mts'
import { recordDeduction, importByteLimit } from '../../services/payments/import.mts'

try {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      'admin-id': { type: 'string' },
      'dry-run': { type: 'boolean' },
      file: { type: 'string' },
      'statement-for': { type: 'string' },
      'source-at': { type: 'string' },
      'ordered-count': { type: 'string' },
      verified: { type: 'boolean' },
    },
  })
  if (!values.verified || !values.file || !values['admin-id']) {
    throw new Error('Missing verification')
  }
  const source = await stat(values.file)
  if (!source.isFile()) throw new Error('Invalid input file')
  const count = values['ordered-count']
  const cutoff = values['source-at']
  if (values['statement-for'] !== undefined) {
    if (values['dry-run'] || !cutoff || new Date(cutoff).toISOString() !== cutoff)
      throw new Error('Expected verified UTC source cutoff')
    const sourceAt = new Date(cutoff)
    const petition = values['statement-for']
    const admin = values['admin-id']
    if (count !== undefined) {
      if (!/^[1-9][0-9]{0,14}$/u.test(count)) throw new Error('Invalid statement count')
      const report = await statementFingerprint(
        statementLines(Bun.file(values.file)),
        Number(count),
      )
      console.info(JSON.stringify(await attestStatement(admin, petition, sourceAt, report)))
    } else {
      if (source.size > 3 * 1024 * 1024) throw new Error('Invalid statement file')
      console.info(
        JSON.stringify(
          await registerStatement(admin, petition, await readFile(values.file), sourceAt),
        ),
      )
    }
  } else {
    if (count !== undefined || cutoff !== undefined || source.size > importByteLimit)
      throw new Error('Invalid adjustment file')
    const bytes = await readFile(values.file)
    const result = await recordDeduction(values['admin-id'], bytes, values['dry-run'])
    console.info(
      JSON.stringify(
        values['dry-run']
          ? {
              dryRun: true,
              digest: result.digest,
              wouldInsert: result.inserted,
              duplicates: result.duplicates,
            }
          : result,
      ),
    )
  }
} catch (err) {
  if (err instanceof InvalidBatch) console.error(JSON.stringify({ problems: err.problems }))
  console.error(
    'Import failed. Check --admin-id, --file, --verified and the file format for the selected operation.',
  )
  process.exitCode = 1
} finally {
  await psql.close()
}
