import { revokeCharity } from './charities.mts'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from './pagination.mts'

export type TopicType = 'person' | 'brand' | 'charity'
type Topic = {
  id: string
  type: TopicType
  name: string
  verified: boolean
  publicFigure: boolean
  reviewable: boolean
}

export async function topics(input: {
  type?: TopicType
  verified?: boolean
  cursor?: string
  id?: string
}) {
  // A moderation change must be reflected on the next read, including private-person eligibility.
  const { rows } = await write<Topic>(sql`/* listTopics */
    SELECT t.id, t.type, t.name, v.charity_id IS NOT NULL AS verified,
           f.topic_id IS NOT NULL AS "publicFigure",
           s.is_enabled AND (t.type <> 'person' OR f.topic_id IS NOT NULL) AS reviewable
    FROM topics t
    JOIN topic_review_settings s ON s.type = t.type
    LEFT JOIN public_figures f ON f.topic_id = t.id
    LEFT JOIN verified_charities v ON v.charity_id = t.id
    WHERE (${input.id ?? null}::uuid IS NULL OR t.id = ${input.id ?? null})
      AND (${input.type ?? null}::topic_types IS NULL OR t.type = ${input.type ?? null})
      AND (${!input.verified} OR v.charity_id IS NOT NULL)
      AND (${input.cursor ?? null}::uuid IS NULL OR t.id < ${input.cursor ?? null})
    ORDER BY t.id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { topics: items, nextCursor }
}

export async function createTopic(type: TopicType, name: string) {
  const { rows } = await write<{ id: string }>(sql`/* createTopic */
    INSERT INTO topics (type, name) VALUES (${type}, ${name}) RETURNING id
  `)
  return rows[0]
}

export async function setTopicStatus(
  actorId: string,
  topicId: string,
  field: 'verified' | 'publicFigure',
  enabled: boolean,
) {
  if (field === 'verified') return !enabled && revokeCharity(actorId, topicId)
  const result = enabled
    ? await write(sql`/* classifyPublicFigure */
    WITH changed AS (
          INSERT INTO public_figures (topic_id, classified_by_id)
          SELECT t.id, u.id FROM topics t JOIN users u ON u.id = ${actorId} AND u.role = 'admin'
          WHERE t.id = ${topicId} AND t.type = 'person'
          ON CONFLICT (topic_id) DO NOTHING
      RETURNING topic_id
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'public_figure', ${actorId}::uuid, topic_id FROM changed
  `)
    : await write(sql`/* revokePublicFigure */
    WITH changed AS (
          DELETE FROM public_figures WHERE topic_id = ${topicId}
          AND EXISTS (SELECT 1 FROM users WHERE id = ${actorId} AND role = 'admin')
      RETURNING topic_id
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'private_person', ${actorId}::uuid, topic_id FROM changed
  `)
  return result.rowCount === 1
}

export async function reviewSettings() {
  const { rows } = await write<{
    settings: Record<TopicType, boolean>
  }>(sql`/* reviewSettings */
    SELECT jsonb_object_agg(type, is_enabled) AS settings FROM topic_review_settings
  `)
  return rows[0]
}

export async function setReviewSetting(actorId: string, type: TopicType, enabled: boolean) {
  const result = await write(sql`/* setReviewSetting */
    WITH changed AS (
      UPDATE topic_review_settings SET is_enabled = ${enabled}
      WHERE type = ${type} AND EXISTS (SELECT 1 FROM users WHERE id = ${actorId} AND role = 'admin')
      RETURNING type
    )
    INSERT INTO admin_decision_events (decision, operator_key, review_type)
    SELECT ${enabled ? 'enable_reviews' : 'disable_reviews'}, ${actorId}::uuid, type FROM changed
  `)
  return result.rowCount === 1
}
