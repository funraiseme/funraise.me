import sql from 'sql-template-strings'
import { beginTransaction, write, type TransactionQuery } from '../../data-stores/psql/index.mts'
import { createPetition } from '../petitions/create.mts'

export type NewPost = { title: string; body: string; topicId: string } & (
  | { type: 'petition'; charityIds: string[]; expiresAt: Date | null }
  | { type: 'review'; rating: number }
  | { type: 'discussion' }
)

async function existingPetition(
  tx: TransactionQuery,
  post: Extract<NewPost, { type: 'petition' }>,
) {
  // lock-reason: prevents: simultaneous identical petitions on one topic; writer: publishPost.
  // A fresh snapshot after the lock sees the previous publisher's committed details.
  await tx(sql`/* holdPetitionTopic */
    SELECT id FROM topics WHERE id=${post.topicId} FOR NO KEY UPDATE
  `)
  const { rows } = await tx<{ id: string }>(sql`/* matchingOpenPetition */
    SELECT p.id FROM post_details d JOIN posts p ON p.id=d.post_id
    LEFT JOIN petition_deadlines deadline ON deadline.petition_id=p.id
    WHERE d.topic_id=${post.topicId} AND p.type='petition'
      AND lower(regexp_replace(p.title,'[[:space:]]+',' ','g'))=lower(regexp_replace(${post.title},'[[:space:]]+',' ','g'))
      AND lower(regexp_replace(d.body,'[[:space:]]+',' ','g'))=lower(regexp_replace(${post.body},'[[:space:]]+',' ','g'))
      AND deadline.expires_at IS NOT DISTINCT FROM ${post.expiresAt}::timestamptz
      AND (deadline.expires_at IS NULL OR deadline.expires_at > statement_timestamp())
      AND NOT EXISTS (SELECT 1 FROM petition_completions WHERE petition_id=p.id)
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id=p.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id=p.author_user_id)
      AND ARRAY(SELECT charity_id FROM petition_charities WHERE petition_id=p.id ORDER BY charity_id LIMIT 26)
          = ${post.charityIds.toSorted()}::uuid[]
    ORDER BY p.id DESC LIMIT 1
  `)
  return rows[0]
}

export async function publishPost(authorId: string, post: NewPost) {
  await using tx = await beginTransaction()
  const id = Bun.randomUUIDv7()
  if (post.type === 'petition') {
    if (!post.charityIds.length || new Set(post.charityIds).size !== post.charityIds.length)
      return null
    const eligible = await tx(sql`/* eligiblePetitionCharities */
      SELECT charity_id FROM verified_charities WHERE charity_id = ANY(${post.charityIds}::uuid[])
    `)
    if (eligible.rowCount !== post.charityIds.length) return null
    const existing = await existingPetition(tx, post)
    if (existing) return { id: existing.id, duplicate: true }
    await createPetition(tx, { id, authorId, title: post.title, charityIds: post.charityIds })
    if (post.expiresAt) {
      const deadline = await tx(sql`/* setPetitionDeadline */
        INSERT INTO petition_deadlines (petition_id, expires_at)
        SELECT ${id}, ${post.expiresAt}::timestamptz WHERE ${post.expiresAt}::timestamptz > statement_timestamp()
      `)
      if (!deadline.rowCount) return null
    }
  } else {
    await tx(sql`/* publishPost */
      INSERT INTO posts (id, type, author_user_id, title)
      VALUES (${id}, ${post.type}, ${authorId}, ${post.title})
    `)
  }
  const details = await tx(sql`/* insertPostDetails */
    INSERT INTO post_details (post_id, topic_id, body, rating)
    SELECT ${id}, t.id, ${post.body}, ${post.type === 'review' ? post.rating : null}
    FROM topics t JOIN topic_review_settings s ON s.type = t.type
    WHERE t.id = ${post.topicId}
      AND (${post.type !== 'review'} OR (
        s.is_enabled AND (t.type <> 'person' OR EXISTS (
          SELECT 1 FROM public_figures WHERE topic_id = t.id
        ))
      ))
  `)
  if (!details.rowCount) return null
  await tx.commit()
  return { id }
}

export async function replyToPost(authorId: string, postId: string, body: string) {
  const { rows } = await write<{ id: string }>(sql`/* replyToPost */
    WITH added AS (
      INSERT INTO post_replies (author_user_id, post_id, body)
      SELECT ${authorId}, d.post_id, ${body}
      FROM post_details d JOIN posts p ON p.id = d.post_id
      JOIN topics t ON t.id = d.topic_id JOIN topic_review_settings s ON s.type = t.type
      WHERE d.post_id = ${postId}
        AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = d.post_id)
        AND (p.type <> 'review' OR (s.is_enabled AND (t.type <> 'person'
          OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))))
      RETURNING id, post_id, author_user_id
    ), notified AS (
      INSERT INTO user_notifications (user_id, actor_user_id, reply_id)
      SELECT p.author_user_id, a.author_user_id, a.id
      FROM added a JOIN posts p ON p.id = a.post_id
      WHERE p.author_user_id <> a.author_user_id
        AND NOT EXISTS (
          SELECT 1 FROM account_closures WHERE user_id IN (p.author_user_id, a.author_user_id)
        )
    )
    SELECT id FROM added
  `)
  return rows[0] ?? null
}
