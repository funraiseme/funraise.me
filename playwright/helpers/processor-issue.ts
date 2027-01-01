import { createPsql } from '@vouchington/postgres'
import sql from 'sql-template-strings'

export async function seedProcessorIssue() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('Set DATABASE_URL for the preview fixture')
  const db = createPsql({ connectionString, migrationExtensions: [] })
  const reference = `settlement:synthetic-${crypto.randomUUID()}`
  try {
    const result = await db.write(sql`/* seedPreviewDiscrepancy */
      INSERT INTO processor_discrepancies (event_reference, kind, expected_minor_units)
      SELECT ${reference}, 'settlement', 1250 FROM users
      WHERE current_database() LIKE 'voucha-tmp-%'
        AND id='019d1100-0000-7000-8000-000000000010' AND role='admin'
    `)
    if (result.rowCount !== 1) throw new Error('Expected a preview administrator')
    return reference
  } finally {
    await db.close()
  }
}
