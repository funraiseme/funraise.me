import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'
import { lockPetition } from './lock.mts'

type Kind = 'evidence' | 'challenge'
type Decision = 'accept' | 'dismiss'
type Submission = {
  id: string
  kind: Kind
  body: string
  resolution: Decision | null
  reason: string | null
}
type Review = {
  id: string
  kind: Kind
  body: string
  petitionId: string
  title: string
  approval: string | null
  own: boolean
}

export async function submitFulfillment(actor: string, petition: string, kind: Kind, body: string) {
  await using tx = await beginTransaction()
  await lockPetition(tx, petition)
  const { rows } = await tx<{ id: string }>(sql`/* submitFulfillment */
    INSERT INTO fulfillment_submissions (
      petition_id, submitted_by_id, kind, body, approved_at, approved_by_id, approval_evidence
    )
    SELECT p.id, ${actor}, ${kind}, ${body}, c.approved_at, c.approved_by_id, c.evidence
    FROM posts p LEFT JOIN petition_completions c ON c.petition_id = p.id AND ${kind} = 'challenge'
    WHERE p.id = ${petition} AND (${kind} = 'evidence' OR c.petition_id IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1 FROM petition_deadlines d WHERE d.petition_id = p.id AND d.expires_at <= statement_timestamp()
          AND NOT EXISTS (SELECT 1 FROM petition_completions WHERE petition_id = p.id)
      )
      AND NOT EXISTS (SELECT 1 FROM collection_requests WHERE petition_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = ${actor})
      AND NOT EXISTS (
        SELECT 1 FROM fulfillment_submissions WHERE petition_id = p.id AND submitted_by_id = ${actor}
          AND kind = ${kind} AND resolution IS NULL
      )
    RETURNING id
  `)
  await tx.commit()
  return rows[0] ?? null
}

export async function memberFulfillment(actor: string, petition: string, cursor?: string) {
  const state = await write<{
    approval: string | null
    queued: boolean
  }>(sql`/* fulfillmentState */
    SELECT c.evidence AS approval, o.petition_id IS NOT NULL AS queued
    FROM posts p LEFT JOIN petition_completions c ON c.petition_id = p.id
    LEFT JOIN collection_requests o ON o.petition_id = p.id
    WHERE p.id = ${petition} AND p.type = 'petition'
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
  `)
  if (!state.rowCount) return null
  const { rows } = await write<Submission>(sql`/* memberFulfillment */
    SELECT id, kind, body, resolution, reason FROM fulfillment_submissions
    WHERE submitted_by_id = ${actor} AND petition_id = ${petition}
      AND (${cursor ?? null}::uuid IS NULL OR id < ${cursor ?? null})
    ORDER BY id DESC LIMIT ${pageSize + 1}
  `)
  return { ...state.rows[0], ...page(rows) }
}

export async function pendingFulfillment(actor: string, cursor?: string) {
  const { rows } = await write<Review>(sql`/* pendingFulfillment */
    SELECT s.id, s.kind, s.body, s.petition_id AS "petitionId", p.title, s.approval_evidence AS approval,
      EXISTS (
        SELECT 1 FROM fulfillment_submissions mine
        WHERE mine.petition_id = s.petition_id AND mine.kind = s.kind
          AND mine.submitted_by_id = ${actor} AND mine.resolution IS NULL
          AND (mine.id = s.id OR s.kind = 'challenge')
      ) AS own
    FROM fulfillment_submissions s JOIN posts p ON p.id = s.petition_id
    WHERE s.resolution IS NULL AND (${cursor ?? null}::uuid IS NULL OR s.id < ${cursor ?? null})
      AND EXISTS (SELECT 1 FROM users WHERE id = ${actor} AND role IN ('admin','moderator','staff'))
    ORDER BY s.id DESC LIMIT ${pageSize + 1}
  `)
  return page(rows)
}

export async function resolveFulfillment(
  actor: string,
  petition: string,
  id: string,
  decision: Decision,
  reason: string,
) {
  await using tx = await beginTransaction()
  await lockPetition(tx, petition)
  const { rows } = await tx<{ kind: Kind }>(sql`/* resolveFulfillment */
    WITH resolved AS (
      UPDATE fulfillment_submissions SET resolution = ${decision}, reason = ${reason},
        resolved_at = now(), resolved_by_id = ${actor}
      WHERE id = ${id} AND petition_id = ${petition} AND resolution IS NULL AND submitted_by_id <> ${actor}
        AND EXISTS (SELECT 1 FROM users WHERE id = ${actor} AND role IN ('admin','moderator','staff'))
        AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = ${actor})
        AND (kind = 'evidence' OR (
          NOT EXISTS (SELECT 1 FROM collection_requests WHERE petition_id = ${petition})
          AND NOT EXISTS (
            SELECT 1 FROM fulfillment_submissions mine WHERE mine.petition_id = ${petition}
              AND mine.kind = 'challenge' AND mine.resolution IS NULL AND mine.submitted_by_id = ${actor}
          )
        ))
      RETURNING kind, id
    ), recorded AS (
      INSERT INTO admin_decision_events (decision, operator_key, record_key)
      SELECT (${decision}::text || '_' || kind::text)::admin_decisions, ${actor}::uuid, id FROM resolved
    )
    SELECT kind FROM resolved
  `)
  if (!rows.length) return false
  if (rows[0].kind === 'challenge' && decision === 'accept') {
    // The submission retains the original approver, evidence and timestamp. Reopening also
    // restores cancellation and requires a fresh approval before any collection request.
    const reopened = await tx(sql`/* reopenPetition */
      DELETE FROM petition_completions WHERE petition_id = ${petition}
        AND approved_at = (SELECT approved_at FROM fulfillment_submissions WHERE id = ${id})
    `)
    if (!reopened.rowCount) return false
    await tx(sql`/* closeRelatedChallenges */
      WITH related AS (
        UPDATE fulfillment_submissions SET resolution = 'accept', reason = ${reason},
          resolved_at = now(), resolved_by_id = ${actor}
        WHERE petition_id = ${petition} AND kind = 'challenge' AND resolution IS NULL
        RETURNING id
      )
      INSERT INTO admin_decision_events (decision, operator_key, record_key)
      SELECT 'accept_challenge', ${actor}::uuid, id FROM related ORDER BY id
    `)
  }
  await tx.commit()
  return true
}
