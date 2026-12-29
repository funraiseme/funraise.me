import { registerStatement } from '../../services/payments/statement-sweep.mts'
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
      verified: { type: 'boolean' },
    },
  })
  if (!values.verified || !values.file || !values['admin-id']) {
    throw new Error('Missing verification')
  }
  const source = await stat(values.file)
  if (!source.isFile() || source.size > importByteLimit) throw new Error('Invalid input file')
  const bytes = await readFile(values.file)
  if (values['statement-for'] !== undefined) {
    if (values['dry-run']) throw new Error('Use Compare statement for a preview')
    const receipt = await registerStatement(values['admin-id'], values['statement-for'], bytes)
    console.info(JSON.stringify(receipt))
  } else {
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
