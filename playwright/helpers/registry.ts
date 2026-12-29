import { createPsql } from '@vouchington/postgres'
import sql from 'sql-template-strings'

export async function seedRegistryCheck(charityId: string, stale: boolean) {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('Set DATABASE_URL for the preview fixture')
  const db = createPsql({ connectionString, migrationExtensions: [] })
  try {
    const result = await db.write(sql`/* seedPreviewRegistryCheck */
      INSERT INTO charity_registry_checks (charity_application_id, source_modified_at, archive_digest, registered_name, deductibility_codes)
      SELECT id, now() - CASE WHEN ${stale} THEN interval '50 days' ELSE interval '1 day' END,
        repeat('b', 64), 'Test Registry Name', 'PC'
      FROM charity_applications
      WHERE current_database() LIKE 'voucha-tmp-%' AND charity_id = ${charityId}
        AND rejected_at IS NULL AND revoked_at IS NULL
      ON CONFLICT (charity_application_id) DO UPDATE SET source_modified_at = excluded.source_modified_at
    `)
    if (result.rowCount !== 1) throw new Error('Expected one preview charity application')
  } finally {
    await db.close()
  }
}
