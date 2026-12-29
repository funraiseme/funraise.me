import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { statementChecks } from '../payments/statement-sweep.mts'

type Counts = {
  fulfillment: number
  reports: number
  charities: number
  grants: number
  reviews: number
  removals: number
  collection: number
}

// Counts are capped at 100+ to keep this dashboard independent of queue depth.
// Expose queue sizes and affected petition IDs only, never provider or donor data.
async function queueCounts() {
  const { rows } = await write<Counts>(sql`/* adminQueueCounts */
    SELECT
      (SELECT count(*)::int FROM (SELECT id FROM fulfillment_submissions
        WHERE resolution IS NULL LIMIT 101) pending) AS fulfillment,
      (SELECT count(*)::int FROM (SELECT id FROM content_reports
        WHERE resolution IS NULL LIMIT 101) pending) AS reports,
      (SELECT count(*)::int FROM (SELECT id FROM charity_applications
        WHERE approved_at IS NULL AND rejected_at IS NULL AND revoked_at IS NULL LIMIT 101) pending) AS charities,
      (SELECT count(*)::int FROM (SELECT id FROM grant_requests
        WHERE approved_at IS NULL AND cancelled_at IS NULL AND entry_id IS NULL LIMIT 101) pending) AS grants,
      (SELECT count(*)::int FROM (SELECT charge_id FROM view_payment_reviews LIMIT 101) pending) AS reviews,
      (SELECT count(*)::int FROM (SELECT id FROM vault_removals LIMIT 101) pending) AS removals,
      (SELECT count(*)::int FROM (SELECT c.petition_id FROM petition_completions c
        WHERE NOT EXISTS (SELECT 1 FROM collection_requests WHERE petition_id=c.petition_id)
          AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id=c.petition_id)
          AND NOT EXISTS (SELECT 1 FROM fulfillment_submissions WHERE petition_id=c.petition_id AND kind='challenge' AND resolution IS NULL)
          AND NOT EXISTS (
            SELECT 1 FROM petition_charities pc LEFT JOIN verified_charities vc USING (charity_id)
            WHERE pc.petition_id=c.petition_id AND vc.charity_id IS NULL
          )
        LIMIT 101) pending) AS collection
  `)
  return rows[0]
}

export async function adminOverview(cursor?: string) {
  const [counts, checks] = await Promise.all([queueCounts(), statementChecks(cursor ?? null)])
  return {
    counts,
    statements: checks.rows.map(({ post_id, checkedAt, stale, mismatch }) => ({
      petitionId: post_id,
      checkedAt,
      stale,
      mismatch,
    })),
    nextCursor: checks.nextCursor,
  }
}
