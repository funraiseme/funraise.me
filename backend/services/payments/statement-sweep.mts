import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { InvalidBatch, uuid } from './adjustments.mts'
import { parseStatement, serializeStatement } from './statement-format.mts'

export async function registerStatement(admin: string, petition: string, bytes: Uint8Array) {
  if (!uuid.test(admin) || !uuid.test(petition) || bytes.length > 3 * 1024 * 1024)
    throw new Error('Invalid statement')
  const entries: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  const statement = parseStatement(entries)
  if (statement instanceof InvalidBatch) throw statement
  const serialized = serializeStatement(statement)
  const { rows } = await write<{ digest: string }>(sql`/* attestStatement */
    WITH expected AS (
      SELECT jsonb_agg(jsonb_build_array(event_reference, kind, charity_id, cents)
        ORDER BY event_reference COLLATE "C") AS movements
      FROM jsonb_to_recordset(${serialized}::jsonb)
        AS input(event_reference text, kind text, charity_id uuid, cents bigint)
    )
    INSERT INTO verified_statements (post_id, administrator_user_id, statement_sha256)
    SELECT p.id, u.id, encode(sha256(convert_to(coalesce(x.movements::text, '[]'), 'UTF8')), 'hex')
    FROM posts p CROSS JOIN users u CROSS JOIN expected x
    WHERE p.id = ${petition} AND p.type = 'petition' AND u.id = ${admin} AND u.role = 'admin'
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = u.id)
    ORDER BY p.id
    ON CONFLICT (post_id) DO UPDATE SET administrator_user_id = excluded.administrator_user_id,
      statement_sha256 = excluded.statement_sha256, verified_at = clock_timestamp()
    RETURNING statement_sha256 AS digest
  `)
  if (!rows[0]) throw new Error('Unauthorized operator or unknown petition')
  return { digest: rows[0].digest, movements: statement.size }
}

type Check = { post_id: string; stale: boolean; mismatch: boolean; checkedAt: Date | null }

export async function statementChecks(cursor: string | null) {
  // One consistent snapshot per batch. The extra ledger row forces a mismatch
  // when a petition outgrows the 10,000-movement statement contract.
  const { rows } = await write<Check>(sql`/* reconcileVerifiedStatements */
    WITH monitored AS (
      (SELECT post_id FROM verified_statements
      WHERE (${cursor}::uuid IS NULL OR post_id > ${cursor})
      ORDER BY post_id LIMIT 32)
      UNION
      (SELECT r.petition_id FROM collection_requests r
      WHERE (${cursor}::uuid IS NULL OR r.petition_id > ${cursor})
        AND EXISTS (SELECT 1 FROM payment_charges c WHERE c.petition_id=r.petition_id AND c.state='settled')
      ORDER BY r.petition_id LIMIT 32)
      ORDER BY post_id LIMIT 32
    )
    SELECT m.post_id, b.verified_at AS "checkedAt",
      coalesce(b.verified_at < now() - interval '24 hours', false) AS stale,
      b.post_id IS NOT NULL AND b.statement_sha256 <> (
        SELECT encode(sha256(convert_to(coalesce(jsonb_agg(
          jsonb_build_array(event_reference, kind, charity_id, usd_minor_units)
          ORDER BY event_reference COLLATE "C")::text, '[]'), 'UTF8')), 'hex')
        FROM (
          SELECT e.event_reference, e.kind, c.charity_id, e.usd_minor_units
          FROM payment_charges c JOIN payment_entries e ON e.charge_id = c.id
          WHERE c.petition_id = b.post_id
          LIMIT 10001
        ) entries
      ) AS mismatch
    FROM monitored m LEFT JOIN verified_statements b USING (post_id)
    ORDER BY m.post_id LIMIT 32
  `)
  return { rows, nextCursor: rows.length === 32 ? rows[31].post_id : null }
}

export async function reconcileStatements(cursor: string | null) {
  const { rows, nextCursor } = await statementChecks(cursor)
  if (rows.some(row => row.mismatch)) console.error('Verified statement discrepancy')
  if (rows.some(row => !row.checkedAt)) console.error('Verified statement missing')
  if (rows.some(row => row.stale)) console.error('Verified statement unavailable')
  return nextCursor
}
