import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type Withdrawal = {
  id: string
  title: string | null
  charityName: string
  pledgedCents: string
  pledgedAt: Date
  withdrawnAt: Date
}

// An edit archives the old version in the same way as a cancellation. A new
// pledge to the same charity can still be active, so never infer its status here.
export async function withdrawnPledges(ownerId: string, cursor?: string) {
  const { rows } = await write<Withdrawal>(sql`/* withdrawnPledges */
    SELECT r.id, CASE WHEN h.post_id IS NULL THEN p.title END AS title,
      t.name AS "charityName", r.usd_minor_units::text AS "pledgedCents",
      r.pledged_at AS "pledgedAt", r.revoked_at AS "withdrawnAt"
    FROM revoked_pledges r
    JOIN posts p ON p.id = r.petition_id
    JOIN topics t ON t.id = r.charity_id
    LEFT JOIN hidden_posts h ON h.post_id = r.petition_id
    WHERE r.owner_user_id = ${ownerId}
      AND r.id < COALESCE(${cursor ?? null}::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
    ORDER BY r.id DESC LIMIT ${pageSize + 1}
  `)
  const result = page(rows)
  return { ...result, hasNextPage: result.nextCursor !== null }
}
