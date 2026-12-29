import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from './pagination.mts'

export async function reportContent(
  actorId: string,
  postId: string,
  replyId: string | null,
  reason: string,
) {
  await using tx = await beginTransaction()
  // lock-reason: prevents: concurrent duplicate open reports by one reporter; writer: reportContent.
  await tx(sql`/* holdReporter */
    SELECT id FROM users WHERE id=${actorId} FOR NO KEY UPDATE
  `)
  const duplicate = await tx<{ id: string }>(sql`/* previousReport */
    SELECT id FROM content_reports WHERE reporter_user_id=${actorId} AND post_id=${postId}
      AND reply_id IS NOT DISTINCT FROM ${replyId}::uuid AND resolution IS NULL
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id=${postId})
      AND NOT EXISTS (SELECT 1 FROM hidden_replies WHERE reply_id=${replyId})
    ORDER BY id DESC LIMIT 1
  `)
  if (duplicate.rows[0]) return { id: duplicate.rows[0].id, duplicate: true }
  const { rows } = await tx<{ id: string }>(sql`/* reportContent */
    INSERT INTO content_reports (post_id, reply_id, reporter_user_id, reason)
    SELECT d.post_id, ${replyId}, ${actorId}, ${reason} FROM post_details d
    WHERE d.post_id = ${postId}
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = d.post_id)
      AND (${replyId}::uuid IS NULL OR EXISTS (
        SELECT 1 FROM post_replies r WHERE r.post_id = d.post_id AND r.id = ${replyId}
          AND NOT EXISTS (SELECT 1 FROM hidden_replies WHERE reply_id = r.id)
      ))
    RETURNING id
  `)
  await tx.commit()
  return rows[0] ?? null
}

type Report = {
  id: string
  postId: string
  replyId: string | null
  reason: string
  title: string
  body: string
  resolution: string | null
  resolvedAt: Date | null
  reviewer: string | null
  reporterName: string
  createdAt: Date
}

export async function openReports(
  actorId: string,
  cursor?: string,
  history = false,
  postId?: string,
) {
  const { rows } = await write<Report>(sql`/* openReports */
    SELECT r.resolution, r.resolved_at AS "resolvedAt", reviewer.name AS reviewer, r.id, r.post_id AS "postId", r.reply_id AS "replyId", r.reason,
           p.title, COALESCE(reply.body, d.body) AS body, u.name AS "reporterName", r.created_at AS "createdAt"
    FROM content_reports r
    JOIN posts p ON p.id = r.post_id
    JOIN post_details d ON d.post_id = r.post_id
    JOIN user_profiles u ON u.user_id = r.reporter_user_id
    LEFT JOIN post_replies reply ON reply.id = r.reply_id
    LEFT JOIN user_profiles reviewer ON reviewer.user_id = r.resolved_by_id
    WHERE (r.resolution IS NOT NULL)=${history}
      AND (${postId ?? null}::uuid IS NULL OR r.post_id=${postId ?? null}) AND (${cursor ?? null}::uuid IS NULL OR r.id < ${cursor ?? null})
      AND EXISTS (SELECT 1 FROM users WHERE id = ${actorId} AND role IN ('staff','moderator','admin'))
    ORDER BY r.id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { reports: items, nextCursor }
}

export async function resolveReport(actorId: string, reportId: string, action: 'hide' | 'dismiss') {
  const result = await write(sql`/* resolveReport */
    WITH decision AS (
      UPDATE content_reports SET resolution = ${action}, resolved_by_id = ${actorId}, resolved_at = now()
      WHERE id = ${reportId} AND resolution IS NULL
        AND EXISTS (SELECT 1 FROM users WHERE id = ${actorId} AND role IN ('staff','moderator','admin'))
      RETURNING id, post_id, reply_id, resolution
    ), hide_post AS (
      INSERT INTO hidden_posts (post_id, report_id)
      SELECT post_id, id FROM decision WHERE reply_id IS NULL AND resolution = 'hide'
      ORDER BY post_id ON CONFLICT (post_id) DO NOTHING
    ), hide_reply AS (
      INSERT INTO hidden_replies (reply_id, report_id)
      SELECT reply_id, id FROM decision WHERE reply_id IS NOT NULL AND resolution = 'hide'
      ORDER BY reply_id ON CONFLICT (reply_id) DO NOTHING
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT ${action}, ${actorId}::uuid, id FROM decision
  `)
  return result.rowCount === 1
}

export async function dismissReports(actorId: string, ids: string[]) {
  await using tx = await beginTransaction()
  // lock-reason: prevents: conflicting bulk resolutions by locking selected open cases in ID order; writer: dismissReports.
  const result = await tx(sql`/* dismissSelectedReports */
   WITH selected AS (
     SELECT id FROM content_reports WHERE id=ANY(${ids}::uuid[]) AND resolution IS NULL
       AND EXISTS(SELECT 1 FROM users WHERE id=${actorId} AND role IN ('staff','moderator','admin'))
     ORDER BY id FOR NO KEY UPDATE
   ), decisions AS (
     UPDATE content_reports r SET resolution='dismiss',resolved_at=now(),resolved_by_id=${actorId}
     FROM selected s WHERE s.id=r.id AND r.resolution IS NULL RETURNING r.id
   )
   INSERT INTO admin_decision_events (decision,operator_key,record_key)
   SELECT 'dismiss',${actorId}::uuid,id FROM decisions
 `)
  if (result.rowCount !== ids.length) return false
  await tx.commit()
  return true
}
