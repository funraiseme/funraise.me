import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'
import { page, pageSize } from './pagination.mts'
import type { NewPost } from './publish.mts'

type PostRow = {
  id: string
  type: NewPost['type']
  title: string
  body: string
  topicId: string
  topicName: string
  authorId: string
  authorName: string
  rating: number | null
  following: boolean
  createdAt: Date
  hasImage: boolean
  completed: boolean
  expiresAt: Date | null
  expired: boolean
  pledgedCents: string
  charities: { id: string; name: string; pledgedCents: string; ownCents: string | null }[]
}

export async function listPosts(viewerId: string | null, input: {
  type?: NewPost['type']; topicId?: string; cursor?: string; following?: boolean; id?: string
}) {
  // The viewer must immediately see newly hidden content disappear and their own pledges reflected.
  const { rows } = await psql.write<PostRow>(sql`/* listPosts */
    WITH selected AS MATERIALIZED (
      SELECT p.id, p.type, p.title, d.body, d.rating, d.created_at AS "createdAt",
             t.id AS "topicId", t.name AS "topicName", p.author_user_id AS "authorId",
             profile.name AS "authorName", follow.followed_id IS NOT NULL AS following,
             EXISTS (SELECT 1 FROM post_images WHERE post_id = p.id) AS "hasImage",
             c.petition_id IS NOT NULL AS completed, deadline.expires_at AS "expiresAt",
             c.petition_id IS NULL AND COALESCE(deadline.expires_at <= statement_timestamp(), false) AS expired
      FROM posts p
      JOIN post_details d ON d.post_id = p.id
      JOIN topics t ON t.id = d.topic_id
      JOIN topic_review_settings settings ON settings.type = t.type
      JOIN user_profiles profile ON profile.user_id = p.author_user_id
      LEFT JOIN completions c ON c.petition_id = p.id
      LEFT JOIN petition_deadlines deadline ON deadline.petition_id = p.id
      LEFT JOIN user_follows follow ON follow.follower_id = ${viewerId}
        AND follow.followed_id = p.author_user_id
      WHERE (${input.id ?? null}::uuid IS NULL OR p.id = ${input.id ?? null})
        AND (${input.type ?? null}::post_types IS NULL OR p.type = ${input.type ?? null})
        AND (${input.cursor ?? null}::uuid IS NULL OR p.id < ${input.cursor ?? null})
        AND (${input.topicId ?? null}::uuid IS NULL OR d.topic_id = ${input.topicId ?? null})
        AND (${!input.following} OR follow.followed_id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
        AND (p.type <> 'review' OR (settings.is_enabled AND (t.type <> 'person'
          OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))))
      ORDER BY p.id DESC LIMIT ${pageSize + 1}
    )
    SELECT selected.*, beneficiaries.charities, beneficiaries.total AS "pledgedCents"
    FROM selected
    CROSS JOIN LATERAL (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', v.charity_id, 'name', v.charity_name,
        'pledgedCents', v.pledged_cents::text, 'ownCents', mine.usd_cents::text
      ) ORDER BY v.charity_id), '[]'::jsonb) AS charities, COALESCE(SUM(v.pledged_cents), 0)::text AS total
      FROM view_petition_charities v
      LEFT JOIN card_pledges mine ON mine.owner_id = ${viewerId}
        AND mine.petition_id = v.petition_id AND mine.charity_id = v.charity_id
      WHERE v.petition_id = selected.id
    ) beneficiaries
    ORDER BY selected.id DESC
  `)
  const { items, nextCursor } = page(rows)
  return { posts: items, nextCursor }
}

type Reply = { id: string; body: string; authorId: string; authorName: string; following: boolean; createdAt: Date }

export async function postThread(viewerId: string | null, id: string, cursor?: string) {
  const { posts } = await listPosts(viewerId, { id })
  if (!posts.length) return null
  const { rows } = await psql.write<Reply>(sql`/* postReplies */
    SELECT r.id, r.body, r.author_user_id AS "authorId", profile.name AS "authorName",
           r.created_at AS "createdAt", follow.followed_id IS NOT NULL AS following
    FROM post_replies r
    JOIN user_profiles profile ON profile.user_id = r.author_user_id
    LEFT JOIN user_follows follow ON follow.follower_id = ${viewerId} AND follow.followed_id = r.author_user_id
    WHERE r.post_id = ${id} AND (${cursor ?? null}::uuid IS NULL OR r.id < ${cursor ?? null})
      AND NOT EXISTS (SELECT 1 FROM hidden_replies WHERE reply_id = r.id)
    ORDER BY r.id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { post: posts[0], replies: items, nextCursor }
}
