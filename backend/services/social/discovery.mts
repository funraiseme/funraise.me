import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from './pagination.mts'

type Filter = { q?: string; cursor?: string; id?: string }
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
  const { rows } = await write<Hit>(sql`/* discoverPosts */
    SELECT p.id, p.type, p.title, left(d.body, 180) AS summary,
      EXISTS (SELECT 1 FROM post_images WHERE post_id = p.id) AS "hasImage"
    FROM posts p JOIN post_details d ON d.post_id = p.id
    JOIN topics t ON t.id = d.topic_id
    JOIN user_profiles profile ON profile.user_id = p.author_user_id
    WHERE p.type IN ('petition', 'discussion')
      AND (${type}::post_types IS NULL OR p.type = ${type})
      AND (${id}::uuid IS NULL OR p.id = ${id})
      AND (${cursor}::uuid IS NULL OR p.id < ${cursor})
      AND (${q}::text IS NULL OR CASE WHEN ${body}
        THEN to_tsvector('simple', d.body) @@ plainto_tsquery('simple', ${q})
        ELSE to_tsvector('simple', p.title) @@ plainto_tsquery('simple', ${q}) END)
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = p.author_user_id)
      AND (t.type <> 'person' OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))
      AND (t.type <> 'charity' OR EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = t.id))
    ORDER BY p.id DESC LIMIT ${pageSize + 1}
  `)
  return rows
}

export async function discoverPosts(kind: PostKind, filter: Filter) {
  const titles = matchPosts(kind, filter, false)
  if (!filter.q) return page(await titles)
  const rows = await Promise.all([titles, matchPosts(kind, filter, true)])
  const unique = new Map(rows.flat().map(hit => [hit.id, hit]))
  return page([...unique.values()].toSorted((a, b) => b.id.localeCompare(a.id)))
}
