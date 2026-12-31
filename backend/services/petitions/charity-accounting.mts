import sql from 'sql-template-strings'
import { beginTransaction, type TransactionQuery } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'
import { ledgerPages } from './ledger-pages.mts'

type Petition = { id: string; title: string | null; active: boolean }
type Listing = { items: Petition[]; activeCount: number; petitionCount: number }

async function petitions(
  tx: TransactionQuery,
  id: string,
  listing: Listing,
  activeOnly: boolean,
  cursor?: string,
  after?: string,
): Promise<void> {
  const { rows } = await tx<Petition & { visible: boolean }>(sql`/* charityPetitionSlice */
    WITH slice AS (
      SELECT petition_id FROM petition_charities
      WHERE charity_id=${id} AND (${after ?? null}::uuid IS NULL OR petition_id<${after ?? null})
      ORDER BY petition_id DESC LIMIT 5000
    )
    SELECT p.id, CASE WHEN h.post_id IS NULL THEN p.title END AS title,
      h.post_id IS NULL OR EXISTS (SELECT 1 FROM card_pledges c
        WHERE c.petition_id=p.id AND c.charity_id=${id}) AS visible,
      h.post_id IS NULL AND verified.charity_id IS NOT NULL AND done.petition_id IS NULL
        AND (d.expires_at IS NULL OR d.expires_at>now()) AS active
    FROM slice v JOIN posts p ON p.id=v.petition_id
    LEFT JOIN verified_charities verified ON verified.charity_id=${id}
    LEFT JOIN hidden_posts h ON h.post_id=p.id
    LEFT JOIN petition_completions done ON done.petition_id=p.id
    LEFT JOIN petition_deadlines d ON d.petition_id=p.id
    ORDER BY p.id DESC LIMIT 5000
  `)
  for (const row of rows) {
    if (!row.visible) continue
    listing.petitionCount++
    if (row.active) listing.activeCount++
    if (
      listing.items.length <= pageSize &&
      (!activeOnly || row.active) &&
      (!cursor || row.id < cursor.toLowerCase())
    )
      listing.items.push({ id: row.id, title: row.title, active: row.active })
  }
  if (rows.length === 5000) await petitions(tx, id, listing, activeOnly, cursor, rows.at(-1)?.id)
}

async function ratings(
  tx: TransactionQuery,
  id: string,
  after?: string,
  priorCount = 0,
  priorSum = 0,
): Promise<{ rating: string | null; reviews: number }> {
  const { rows } = await tx<{ post_id: string; rating: number | null }>(sql`/* charityRatingSlice */
    WITH slice AS (
      SELECT post_id,rating FROM post_details WHERE topic_id=${id}
        AND (${after ?? null}::uuid IS NULL OR post_id>${after ?? null})
      ORDER BY post_id LIMIT 5000
    )
    SELECT d.post_id,CASE WHEN p.type='review' AND h.post_id IS NULL THEN d.rating END AS rating
    FROM slice d JOIN posts p ON p.id=d.post_id
    JOIN topic_review_settings s ON s.type='charity' AND s.is_enabled
    LEFT JOIN hidden_posts h ON h.post_id=d.post_id
    ORDER BY d.post_id LIMIT 5000
  `)
  let count = priorCount
  let sum = priorSum
  for (const row of rows)
    if (row.rating !== null) {
      sum += row.rating
      count++
    }
  if (rows.length === 5000) return ratings(tx, id, rows.at(-1)?.post_id, count, sum)
  return { reviews: count, rating: count ? (Math.round((sum * 10) / count) / 10).toFixed(1) : null }
}

export async function charityAccounting(
  charityId: string,
  cursor: string | undefined,
  activeOnly: boolean,
) {
  await using tx = await beginTransaction()
  await tx(sql`/* charitySnapshot */ SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`)
  const { rows } = await tx<{ name: string }>(sql`/* charityAccounting */
    SELECT name FROM topics WHERE id=${charityId} AND type='charity' LIMIT 1
  `)
  if (!rows.length) return null
  const listing: Listing = { items: [], activeCount: 0, petitionCount: 0 }
  await petitions(tx, charityId, listing, activeOnly, cursor)
  const { items, nextCursor } = page(listing.items)
  const summary = await ratings(tx, charityId)
  const result = await ledgerPages(
    tx,
    charityId,
    items.map(row => row.id),
  )
  await tx.commit()
  return {
    charityId,
    charityName: rows[0].name,
    currency: 'USD',
    totals: result.totals,
    activeCount: listing.activeCount,
    petitionCount: listing.petitionCount,
    ...summary,
    petitions: items.map(item => Object.assign(item, result.forPetition(item.id))),
    nextCursor,
  }
}
