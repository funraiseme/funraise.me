import sql from 'sql-template-strings'
import { createHash } from 'node:crypto'
import { beginTransaction, type TransactionQuery, write } from '../../data-stores/psql/index.mts'
import { InvalidBatch, uuid } from './adjustments.mts'
import { parseStatement, serializeStatement } from './statement-format.mts'

export async function registerStatement(
  admin: string,
  petition: string,
  bytes: Uint8Array,
  sourceAt?: Date,
) {
  if (!uuid.test(admin) || !uuid.test(petition) || bytes.length > 3 * 1024 * 1024)
    throw new Error('Invalid statement')
  const entries: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  const statement = parseStatement(entries)
  if (statement instanceof InvalidBatch) throw statement
  const serialized = serializeStatement(statement)
  const { rows } = await write<{ digest: string }>(sql`/* normalizeStatement */
    WITH expected AS (
      SELECT jsonb_agg(jsonb_build_array(event_reference, kind, charity_id, cents)
        ORDER BY event_reference COLLATE "C") AS movements
      FROM jsonb_to_recordset(${serialized}::jsonb)
        AS input(event_reference text, kind text, charity_id uuid, cents bigint)
    )
    SELECT encode(sha256(convert_to(coalesce(movements::text, '[]'), 'UTF8')), 'hex') AS digest FROM expected LIMIT 1
  `)
  return attestStatement(admin, petition, sourceAt, {
    digest: rows[0].digest,
    movements: statement.size,
  })
}

export async function attestStatement(
  admin: string,
  petition: string,
  sourceAt: Date | undefined,
  report: { digest: string; movements: number },
) {
  const { rows } = await write(sql`/* attestStatement */
    WITH target AS (
    INSERT INTO verified_statements (post_id, administrator_user_id, statement_sha256, verified_at)
    SELECT p.id, u.id, ${report.digest}, coalesce(${sourceAt ?? null}::timestamptz,clock_timestamp())
    FROM posts p CROSS JOIN users u
    WHERE p.id = ${petition} AND p.type = 'petition' AND u.id = ${admin} AND u.role = 'admin'
      AND coalesce(${sourceAt ?? null}::timestamptz,now()) <= clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = u.id)
    ORDER BY p.id
    ON CONFLICT (post_id) DO UPDATE SET administrator_user_id = excluded.administrator_user_id,
      statement_sha256 = excluded.statement_sha256, verified_at = excluded.verified_at
    WHERE verified_statements.verified_at < excluded.verified_at
      OR (verified_statements.verified_at = excluded.verified_at AND verified_statements.statement_sha256 = excluded.statement_sha256)
    RETURNING post_id,administrator_user_id,statement_sha256,verified_at
    )
    INSERT INTO statement_events(record_key,operator_key,statement_sha256,verified_at)
    SELECT post_id,administrator_user_id,statement_sha256,verified_at FROM target ORDER BY post_id
    RETURNING id
  `)
  if (!rows[0]) throw new Error('Unauthorized operator, unknown petition or invalid cutoff')
  return report
}

type Target = {
  post_id: string
  stale: boolean
  checkedAt: Date | null
  digest: string | null
  previous: string | null
}

async function ledgerDigest(
  tx: TransactionQuery,
  post: string,
  after = '',
  hash = createHash('sha256').update('['),
): Promise<string> {
  const { rows } = await tx<{ key: string; movement: string }>(sql`/* statementLedgerPage */
    SELECT e.event_reference AS key,jsonb_build_array(e.event_reference,e.kind,c.charity_id,e.usd_minor_units)::text AS movement
    FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
    WHERE c.petition_id=${post} AND e.event_reference COLLATE "C" > ${after}
    ORDER BY e.event_reference COLLATE "C" LIMIT 5000
  `)
  if (rows.length) {
    if (after) hash.update(', ')
    hash.update(rows.map(row => row.movement).join(', '))
    if (rows.length === 5000) return ledgerDigest(tx, post, rows[4999].key, hash)
  }
  return hash.update(']').digest('hex')
}

async function comparisons(cursor: string | null, through?: string) {
  await using tx = await beginTransaction()
  await tx(sql`/* statementSnapshot */ SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`)
  const targets = await tx<Target>(sql`/* reconcileVerifiedStatements */
    WITH monitored AS (
      (SELECT post_id FROM verified_statements
      WHERE (${cursor}::uuid IS NULL OR post_id > ${cursor})
        AND (${through ?? null}::uuid IS NULL OR post_id <= ${through ?? null})
      ORDER BY post_id LIMIT 32)
      UNION
      (SELECT r.petition_id FROM collection_requests r
      WHERE (${cursor}::uuid IS NULL OR r.petition_id > ${cursor})
        AND (${through ?? null}::uuid IS NULL OR r.petition_id <= ${through ?? null})
        AND EXISTS (SELECT 1 FROM payment_charges c WHERE c.petition_id=r.petition_id AND c.state='settled')
      ORDER BY r.petition_id LIMIT 32)
      ORDER BY post_id LIMIT 32
    )
    SELECT m.post_id,b.verified_at AS "checkedAt",b.statement_sha256 AS digest,
      coalesce(b.verified_at < now() - interval '24 hours', false) AS stale,
      (SELECT id FROM statement_events WHERE record_key=m.post_id AND verified_at=b.verified_at AND statement_sha256=b.statement_sha256 ORDER BY id DESC LIMIT 1) AS previous
    FROM monitored m LEFT JOIN verified_statements b USING (post_id)
    ORDER BY m.post_id LIMIT 32
  `)
  const rows: Array<Target & { mismatch: boolean }> = []
  async function compareNext(): Promise<void> {
    const target = targets.rows[rows.length]
    if (!target) return
    const mismatch =
      target.digest !== null && target.digest !== (await ledgerDigest(tx, target.post_id))
    rows.push({ ...target, mismatch })
    return compareNext()
  }
  await compareNext()
  await tx.commit()
  return { rows, nextCursor: rows.length === 32 ? rows[31].post_id : null }
}

export async function statementChecks(cursor: string | null) {
  const { rows, nextCursor } = await comparisons(cursor)
  return {
    rows: rows.map(({ post_id, stale, mismatch, checkedAt }) => ({
      post_id,
      stale,
      mismatch,
      checkedAt,
    })),
    nextCursor,
  }
}

export async function reconcileStatements(cursor: string | null, through?: string) {
  const { rows, nextCursor } = await comparisons(cursor, through)
  const checks = rows.filter(row => row.previous)
  if (checks.length)
    await write(sql`/* recordStatementTransitions */
    INSERT INTO statement_events(record_key,operator_key,statement_sha256,verified_at,has_mismatch,previous_event_id)
    SELECT h.record_key,h.operator_key,h.statement_sha256,h.verified_at,x.mismatch,h.id
    FROM jsonb_to_recordset(${JSON.stringify(checks)}::jsonb) AS x(previous uuid,mismatch boolean)
    JOIN statement_events h ON h.id=x.previous
    WHERE h.has_mismatch IS DISTINCT FROM x.mismatch
      AND h.id=(SELECT id FROM statement_events WHERE record_key=h.record_key ORDER BY id DESC LIMIT 1)
    ORDER BY h.id ON CONFLICT(previous_event_id) DO NOTHING
  `)
  if (rows.some(row => row.mismatch)) console.error('Verified statement discrepancy')
  if (rows.some(row => !row.checkedAt)) console.error('Verified statement missing')
  if (rows.some(row => row.stale)) console.error('Verified statement unavailable')
  return nextCursor
}
