import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type PledgeRow = {
  id: string
  petitionId: string
  title: string | null
  charityId: string
  charityName: string
  pledgedAt: Date
  pledgedCents: string
  status: 'pledged' | 'approved' | 'ready' | 'submitted' | 'uncertain' | 'declined' | 'settled'
}

export async function pledgeHistory(ownerId: string, cursor?: string) {
  const [at, petitionId, charityId] = cursor?.split('|') ?? []
  // The first read after a successful pledge must include the new row.
  const { rows } = await psql.write<PledgeRow>(sql`/* memberPledgeHistory */
    SELECT concat_ws('|', (extract(epoch FROM p.pledged_at) * 1000000)::bigint, p.petition_id, p.charity_id) AS id,
           p.petition_id AS "petitionId", CASE WHEN h.post_id IS NULL THEN post.title END AS title,
           p.charity_id AS "charityId", t.name AS "charityName", p.pledged_at AS "pledgedAt",
           p.usd_cents::text AS "pledgedCents",
           COALESCE(c.state::text, CASE WHEN o.petition_id IS NOT NULL THEN 'ready'
             WHEN done.petition_id IS NOT NULL THEN 'approved' ELSE 'pledged' END) AS status
    FROM card_pledges p
    JOIN posts post ON post.id = p.petition_id
    JOIN topics t ON t.id = p.charity_id
    LEFT JOIN hidden_posts h ON h.post_id = p.petition_id
    LEFT JOIN completions done ON done.petition_id = p.petition_id
    LEFT JOIN collection_outbox o ON o.petition_id = p.petition_id
    LEFT JOIN payment_charges c ON c.owner_id = p.owner_id AND c.petition_id = p.petition_id AND c.charity_id = p.charity_id
    WHERE p.owner_id = ${ownerId}
      AND (${at ?? null}::bigint IS NULL OR (p.pledged_at, p.petition_id, p.charity_id) <
        (TIMESTAMPTZ 'epoch' + ${at ?? null}::bigint * INTERVAL '1 microsecond',
         ${petitionId ?? null}::uuid, ${charityId ?? null}::uuid))
    ORDER BY p.pledged_at DESC, p.petition_id DESC, p.charity_id DESC
    LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return {
    pledges: items.map(({ id: _cursor, ...pledge }) => pledge),
    nextCursor,
    hasNextPage: nextCursor !== null,
  }
}
