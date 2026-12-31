import { createPsql } from '@vouchington/postgres'
import sql from 'sql-template-strings'

// Place the discrepancy on the previous page and its corrected statement on the latest one.
export async function seedStatementHistory(petitionId: string) {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('Set DATABASE_URL for the preview fixture')
  const db = createPsql({ connectionString, migrationExtensions: [] })
  try {
    const result = await db.write(sql`/* seedPreviewStatementHistory */
      WITH target AS (
        INSERT INTO verified_statements(post_id,administrator_user_id,statement_sha256)
        SELECT p.id,u.id,encode(sha256(convert_to('[]','UTF8')),'hex')
        FROM posts p JOIN users u ON u.id=p.author_user_id
        WHERE current_database() LIKE 'voucha-tmp-%' AND p.id=${petitionId} AND u.role='admin'
        ORDER BY p.id RETURNING post_id,administrator_user_id,verified_at,statement_sha256
      )
      INSERT INTO statement_events(record_key,operator_key,statement_sha256,verified_at,has_mismatch)
      SELECT post_id,administrator_user_id,CASE WHEN n>=31 THEN statement_sha256 ELSE repeat('a',64) END,
        verified_at - greatest(31-greatest(n,2),0)*interval '1 hour', CASE WHEN n=2 THEN true WHEN n=32 THEN false END
      FROM target CROSS JOIN generate_series(1,32) n ORDER BY n
    `)
    if (result.rowCount !== 32) throw new Error('Expected one preview statement history')
  } finally {
    await db.close()
  }
}
