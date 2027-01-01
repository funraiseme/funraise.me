import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from './pagination.mts'
import type { NewPost } from './publish.mts'

type PostRow = {
  id: string
  type: NewPost['type']
  title: string
  body: string
  topicId: string
  topicName: string
  authorId: string | null
  authorName: string
  rating: number | null
  following: boolean
  createdAt: Date
  hasImage: boolean
  completed: boolean
  expiresAt: Date | null
  expired: boolean
  pledgedCents: string
  charities: {
    id: string
    name: string
    verified: boolean
    pledgedCents: string
    ownCents: string | null
  }[]
}

export async function listPosts(
  viewerId: string | null,
  input: {
    type?: NewPost['type']
    topicId?: string
    cursor?: string
    following?: boolean
    id?: string
  },
) {
  // The viewer must immediately see newly hidden content disappear and their own pledges reflected.
  const { id = null, type = null, cursor = null, topicId = null, following = false } = input
  const { rows } = await write<PostRow>(sql`/* listPosts */
    WITH selected AS MATERIALIZED (
      SELECT p.id, p.type, p.title, d.body, d.rating, d.created_at AS "createdAt",
             t.id AS "topicId", t.name AS "topicName",
             CASE WHEN NOT EXISTS (SELECT 1 FROM account_closures WHERE user_id = p.author_user_id)
               AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = p.author_user_id)
               THEN p.author_user_id END AS "authorId",
             profile.name AS "authorName", follow.followed_user_id IS NOT NULL AS following,
             EXISTS (SELECT 1 FROM post_images WHERE post_id = p.id) AS "hasImage",
             c.petition_id IS NOT NULL AS completed, deadline.expires_at AS "expiresAt",
             c.petition_id IS NULL AND COALESCE(deadline.expires_at <= statement_timestamp(), false) AS expired
      FROM posts p
      JOIN post_details d ON d.post_id = p.id
      JOIN topics t ON t.id = d.topic_id
      JOIN topic_review_settings rules ON rules.type = t.type
      JOIN user_profiles profile ON profile.user_id = p.author_user_id
      LEFT JOIN petition_completions c ON c.petition_id = p.id
      LEFT JOIN petition_deadlines deadline ON deadline.petition_id = p.id
      LEFT JOIN user_follows follow ON follow.follower_user_id = ${viewerId}
        AND follow.followed_user_id = p.author_user_id
      WHERE (${id}::uuid IS NULL OR p.id = ${id})
        AND (${type}::post_types IS NULL OR p.type = ${type})
        AND (${cursor}::uuid IS NULL OR p.id < ${cursor})
        AND (${topicId}::uuid IS NULL OR d.topic_id = ${topicId})
        AND (${!following} OR follow.followed_user_id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
        AND (p.type <> 'review' OR (rules.is_enabled AND (t.type <> 'person'
          OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))))
      ORDER BY p.id DESC LIMIT ${pageSize + 1}
    )
    SELECT s.id, s.type, s.title, s.body, s.rating, s."createdAt", s."topicId", s."topicName",
           s."authorId", s."authorName", s.following, s."hasImage", s.completed, s."expiresAt", s.expired,
           beneficiaries.charities, beneficiaries.total AS "pledgedCents"
    FROM selected s
    CROSS JOIN LATERAL (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', v.charity_id, 'name', v.charity_name, 'verified', verified.charity_id IS NOT NULL,
        'pledgedCents', v.pledged_cents::text, 'ownCents', mine.usd_minor_units::text
      ) ORDER BY v.charity_id), '[]'::jsonb) AS charities, COALESCE(SUM(v.pledged_cents), 0)::text AS total
      FROM view_petition_charities v
      LEFT JOIN verified_charities verified ON verified.charity_id = v.charity_id
      LEFT JOIN card_pledges mine ON mine.owner_user_id = ${viewerId}
        AND mine.petition_id = v.petition_id AND mine.charity_id = v.charity_id
      WHERE v.petition_id = s.id
    ) beneficiaries
    ORDER BY s.id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { posts: items, nextCursor }
}

type Reply = {
  id: string
  body: string
  authorId: string | null
  authorName: string
  following: boolean
  createdAt: Date
}

export async function postThread(viewerId: string | null, id: string, cursor?: string) {
  const { posts } = await listPosts(viewerId, { id })
  if (!posts.length) return null
  const { rows } = await write<Reply>(sql`/* postReplies */
    SELECT r.id, r.body,
           CASE WHEN NOT EXISTS (SELECT 1 FROM account_closures WHERE user_id = r.author_user_id)
             AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = r.author_user_id)
             THEN r.author_user_id END AS "authorId",
           profile.name AS "authorName",
           r.created_at AS "createdAt", follow.followed_user_id IS NOT NULL AS following
    FROM post_replies r
    JOIN user_profiles profile ON profile.user_id = r.author_user_id
    LEFT JOIN user_follows follow ON follow.follower_user_id = ${viewerId} AND follow.followed_user_id = r.author_user_id
    WHERE r.post_id = ${id} AND (${cursor ?? null}::uuid IS NULL OR r.id < ${cursor ?? null})
      AND NOT EXISTS (SELECT 1 FROM hidden_replies WHERE reply_id = r.id)
    ORDER BY r.id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { post: posts[0], replies: items, nextCursor }
}
