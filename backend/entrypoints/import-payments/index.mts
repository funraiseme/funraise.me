import { readFile, stat } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { psql } from '../../data-stores/psql/index.mts'
import { recordDeduction } from '../../services/payments/import.mts'

try {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      'admin-id': { type: 'string' },
      file: { type: 'string' },
      verified: { type: 'boolean' },
    },
  })
  if (!values.verified || !values.file || !values['admin-id']) {
    throw new Error('Missing verification')
  }
  const source = await stat(values.file)
  if (!source.isFile() || source.size > 1_048_576) throw new Error('Invalid input file')
  const result = await recordDeduction(values['admin-id'], await readFile(values.file))
  console.info(JSON.stringify(result))
} catch {
  console.error(
    'Import failed. Check --admin-id, --file, --verified and the adjustment file against the ledger.',
  )
  process.exitCode = 1
} finally {
  await psql.close()
}
