import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from './pagination.mts'

type Filter = {
  q?: string
  cursor?: string
  id?: string
  category?: string
  author?: string
  trending?: boolean
  score?: number
}
type Hit = {
  id: string
  type: string
  title: string
  summary: string
  hasImage: boolean
}

// Use the primary to honor revocation and moderation on the very next page.
// Both search and SEO consume this same projection. Never select actor data.
export async function discoverTopics(charities: boolean, filter: Filter) {
  const { q = null, cursor = null, id = null } = filter
  const { rows } = await write<Hit>(sql`/* discoverTopics */
    SELECT t.id, t.type, t.name AS title, '' AS summary, false AS "hasImage"
    FROM topics t
    WHERE (${id}::uuid IS NULL OR t.id = ${id})
      AND (${cursor}::uuid IS NULL OR t.id < ${cursor})
      AND (${q}::text IS NULL OR to_tsvector('simple', t.name) @@ plainto_tsquery('simple', ${q}))
      AND (${filter.category ?? null}::topic_types IS NULL OR t.type = ${filter.category ?? null})
      AND (${!charities} OR t.type = 'charity')
      AND (t.type <> 'person' OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))
      AND (t.type <> 'charity' OR EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = t.id))
    ORDER BY t.id DESC LIMIT ${pageSize + 1}
  `)
  return page(rows)
}

type PostKind = 'petition' | 'discussion' | 'post'

// Apply visibility and cursor predicates before each limit so a large set of
// moderated matches cannot crowd out public results. The separate queries
// let PostgreSQL use the GIN index on each side of the join.
async function matchPosts(kind: PostKind, filter: Filter, body: boolean) {
  const type = kind === 'post' ? null : kind
  const { q = null, cursor = null, id = null } = filter
  // A constant rank lets newest-first queries seek by post ID without a global score sort.
  const trending = filter.trending ?? false
  const { rows } = await write<Hit & { rank: number }>(sql`/* discoverPosts */
    WITH activity AS (
      SELECT recent.post_id, COUNT(DISTINCT recent.actor_id)::int AS score
      FROM (
        (SELECT post_id, author_user_id AS actor_id FROM post_replies
        WHERE ${trending}
          AND created_at >= statement_timestamp() - INTERVAL '7 days'
          AND NOT EXISTS (SELECT 1 FROM hidden_replies WHERE reply_id = post_replies.id)
        ORDER BY id DESC LIMIT 5000)
        UNION ALL
        (SELECT petition_id, owner_user_id FROM card_pledges
        WHERE ${trending}
          AND pledged_at >= statement_timestamp() - INTERVAL '7 days'
        ORDER BY pledged_at DESC, owner_user_id DESC, petition_id DESC, charity_id DESC LIMIT 5000)
      ) recent
      WHERE NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = recent.actor_id)
        AND NOT EXISTS (SELECT 1 FROM account_closures WHERE user_id = recent.actor_id)
      GROUP BY recent.post_id
    )
    SELECT CASE WHEN ${trending} THEN COALESCE(a.score,0) ELSE 0 END AS rank,
      p.id, p.type, p.title, left(d.body, 180) AS summary,
      EXISTS (SELECT 1 FROM post_images WHERE post_id = p.id) AS "hasImage"
    FROM posts p JOIN post_details d ON d.post_id = p.id
    JOIN topics t ON t.id = d.topic_id
    JOIN user_profiles profile ON profile.user_id = p.author_user_id
    LEFT JOIN activity a ON a.post_id = p.id
    WHERE p.type IN ('petition', 'discussion')
      AND (${type}::post_types IS NULL OR p.type = ${type})
      AND (${id}::uuid IS NULL OR p.id = ${id})
      AND (${filter.category ?? null}::topic_types IS NULL OR t.type = ${filter.category ?? null})
      AND (${filter.author ?? null}::uuid IS NULL OR p.author_user_id = ${filter.author ?? null})
      AND (${trending} OR ${cursor}::uuid IS NULL OR p.id < ${cursor})
      AND (${!trending} OR ${cursor}::uuid IS NULL OR a.score < ${filter.score ?? 0}::int
        OR (a.score = ${filter.score ?? 0}::int AND p.id < ${cursor}::uuid)
        OR (a.score IS NULL AND (${(filter.score ?? 0) > 0} OR p.id < ${cursor}::uuid)))
      AND (${q}::text IS NULL OR CASE WHEN ${body}
        THEN to_tsvector('simple', d.body) @@ plainto_tsquery('simple', ${q})
        ELSE to_tsvector('simple', p.title) @@ plainto_tsquery('simple', ${q}) END)
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = p.author_user_id)
      AND (t.type <> 'person' OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))
      AND (t.type <> 'charity' OR EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = t.id))
    ORDER BY rank DESC, p.id DESC LIMIT ${pageSize + 1}
  `)
  return rows
}

export async function discoverPosts(kind: PostKind, filter: Filter) {
  const titles = matchPosts(kind, filter, false)
  const rows = await Promise.all(filter.q ? [titles, matchPosts(kind, filter, true)] : [titles])
  const unique = new Map(rows.flat().map(hit => [hit.id, hit]))
  const sorted = [...unique.values()].toSorted(
    (a, b) => b.rank - a.rank || b.id.localeCompare(a.id),
  )
  const result = page(sorted)
  const last = result.items[pageSize - 1]
  return {
    items: result.items.map(({ rank: _rank, ...post }) => post),
    nextCursor:
      filter.trending && result.nextCursor ? `${last.rank}|${last.id}` : result.nextCursor,
  }
}

// A profile lists authored, visible contributions only. Pledge activity stays in the follower feed.
export async function publicReplies(author: string, cursor?: string) {
  const { rows } = await write<{
    id: string
    postId: string
    title: string
    summary: string
  }>(sql`/* publicReplies */
    SELECT r.id, p.id AS "postId", p.title, left(r.body,180) AS summary
    FROM post_replies r
    JOIN posts p ON p.id = r.post_id
    JOIN post_details d ON d.post_id = p.id
    JOIN topics t ON t.id = d.topic_id
    WHERE r.author_user_id = ${author} AND p.type IN ('petition','discussion')
      AND (${cursor ?? null}::uuid IS NULL OR r.id < ${cursor ?? null})
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM hidden_replies WHERE reply_id = r.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id IN (p.author_user_id,r.author_user_id))
      AND (t.type <> 'person' OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))
      AND (t.type <> 'charity' OR EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = t.id))
    ORDER BY r.id DESC LIMIT ${pageSize + 1}
  `)
  return page(rows)
}
