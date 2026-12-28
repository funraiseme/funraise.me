import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type Item = {
  id: string
  actorName: string
  postId: string | null
  title: string | null
  createdAt: Date
  read: boolean
}

export async function inbox(userId: string, cursor?: string) {
  const { rows } = await psql.write<Item>(sql`/* userInbox */
    SELECT n.id, profile.name AS "actorName", p.id AS "postId", p.title,
           n.created_at AS "createdAt", n.read_at IS NOT NULL AS read
    FROM user_notifications n
    JOIN user_profiles profile ON profile.user_id = n.actor_user_id
    LEFT JOIN post_replies r ON r.id = n.reply_id
    LEFT JOIN posts p ON p.id = r.post_id
    LEFT JOIN post_details d ON d.post_id = p.id
    LEFT JOIN topics t ON t.id = d.topic_id
    LEFT JOIN topic_review_settings s ON s.type = t.type
    WHERE n.user_id = ${userId}
      AND (${cursor ?? null}::uuid IS NULL OR n.id < ${cursor ?? null})
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = n.actor_user_id)
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM hidden_replies WHERE reply_id = n.reply_id)
      AND (p.type IS DISTINCT FROM 'review' OR (s.is_enabled AND
        (t.type <> 'person' OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))))
    ORDER BY n.id DESC LIMIT ${pageSize + 1}
  `)
  return page(rows)
}

export async function markRead(userId: string, id: string) {
  const { rowCount } = await psql.write(sql`/* markNotificationRead */
    UPDATE user_notifications SET read_at = COALESCE(read_at, now())
    WHERE user_id = ${userId} AND id = ${id}
  `)
  return rowCount === 1
}
