import sql from 'sql-template-strings'
import { read } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type Observation = {
  id: string
  sourceAt: Date
  recordedAt: Date
  mismatch: boolean | null
}

// Keep registration and comparison events even when a newer statement supersedes them.
// Limit inside the lateral join so the petition existence check cannot expand the scan.
export async function statementHistory(petition: string, cursor?: string) {
  const { rows } = await read<Observation | { id: null }>(sql`/* publicStatementHistory */
    SELECT e.id, e.verified_at AS "sourceAt", e.occurred_at AS "recordedAt", e.has_mismatch AS mismatch
    FROM posts p LEFT JOIN LATERAL (
      SELECT id,verified_at,occurred_at,has_mismatch FROM statement_events
      WHERE record_key=p.id AND id < coalesce(${cursor ?? null}::uuid,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
      ORDER BY id DESC LIMIT ${pageSize + 1}
    ) e ON true
    WHERE p.id=${petition} AND p.type='petition'
    ORDER BY e.id DESC LIMIT ${pageSize + 1}
  `)
  if (!rows.length) return null
  const result = page(rows.filter((row): row is Observation => row.id !== null))
  return { ...result, hasNextPage: result.nextCursor !== null }
}
