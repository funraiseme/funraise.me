import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'
import { page, pageSize } from './pagination.mts'

export async function users(viewerId: string | null, cursor?: string) {
  const { rows } = await psql.write<{ id: string; name: string; following: boolean }>(sql`/* discoverProfiles */
    SELECT profile.user_id AS id, profile.name, follow.followed_id IS NOT NULL AS following
    FROM user_profiles profile LEFT JOIN user_follows follow
      ON follow.follower_id = ${viewerId} AND follow.followed_id = profile.user_id
    WHERE (${cursor ?? null}::uuid IS NULL OR profile.user_id < ${cursor ?? null})
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = profile.user_id)
    ORDER BY profile.user_id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { users: items, nextCursor }
}

export async function followUser(viewerId: string, targetId: string, following: boolean) {
  if (viewerId === targetId) return null
  const { rows } = await psql.write<{ id: string }>(sql`/* followUser */
    WITH target AS (
      SELECT user_id AS id FROM user_profiles
      WHERE user_id = ${targetId} AND user_id <> ${viewerId}
        AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = ${targetId})
    ), added AS (
      INSERT INTO user_follows (follower_id, followed_id)
      SELECT ${viewerId}, id FROM target WHERE ${following}
      ON CONFLICT DO NOTHING RETURNING follower_id, followed_id
    ), notified AS (
      INSERT INTO user_notifications (user_id, actor_user_id)
      SELECT followed_id, follower_id FROM added ON CONFLICT DO NOTHING
    ), removed AS (
      DELETE FROM user_follows WHERE follower_id = ${viewerId} AND followed_id = ${targetId}
        AND ${!following} RETURNING follower_id, followed_id
    ), withdrawn AS (
      DELETE FROM user_notifications n USING removed r
      WHERE n.user_id = r.followed_id AND n.actor_user_id = r.follower_id AND n.reply_id IS NULL
    )
    SELECT id FROM target
  `)
  return rows.length ? { following } : null
}

type Activity = {
  petitionId: string; title: string; authorId: string; authorName: string
  charityId: string; charityName: string; createdAt: Date; cursor: string
}

export async function followedPledges(viewerId: string, cursor?: string) {
  const [at, owner, petition, charity] = cursor?.split('|') ?? []
  const { rows } = await psql.write<Activity>(sql`/* followedPledges */
    SELECT c.petition_id AS "petitionId", p.title, c.owner_id AS "authorId",
           profile.name AS "authorName", c.charity_id AS "charityId", t.name AS "charityName",
           c.pledged_at AS "createdAt",
           concat_ws('|', (extract(epoch FROM c.pledged_at) * 1000000)::bigint, c.owner_id,
                     c.petition_id, c.charity_id) AS cursor
    FROM card_pledges c
    JOIN user_follows f ON f.followed_id = c.owner_id AND f.follower_id = ${viewerId}
    JOIN user_profiles profile ON profile.user_id = c.owner_id
    JOIN posts p ON p.id = c.petition_id
    JOIN topics t ON t.id = c.charity_id
    WHERE NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = c.petition_id)
      AND (${at ?? null}::bigint IS NULL OR (c.pledged_at, c.owner_id, c.petition_id, c.charity_id) <
        (TIMESTAMPTZ 'epoch' + ${at ?? null}::bigint * INTERVAL '1 microsecond',
         ${owner ?? null}::uuid, ${petition ?? null}::uuid, ${charity ?? null}::uuid))
    ORDER BY c.pledged_at DESC, c.owner_id DESC, c.petition_id DESC, c.charity_id DESC
    LIMIT ${pageSize + 1}
  `)
  const nextCursor = rows.length > pageSize ? rows[pageSize - 1].cursor : null
  const pledges = rows.slice(0, pageSize).map(({ cursor: _cursor, ...activity }) => activity)
  return { pledges, nextCursor }
}
