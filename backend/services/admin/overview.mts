import { processorCoverage } from '../payments/processor-health.mts'
import { sweepHealth } from '../payments/sweep-health.mts'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { queueHealth } from './queue-health.mts'
import { statementChecks } from '../payments/statement-sweep.mts'

type Counts = {
  uncertain: number
  submitted: number
  pendingDispatch: number
  fulfillment: number
  reports: number
  charities: number
  grants: number
  approvedGrants: number
  transfers: number
  discrepancies: number
  notices: number
  reviews: number
  removals: number
  removalsDue: number
  removalsWaiting: number
  collection: number
}

// Counts are capped at 100+ to keep this dashboard independent of queue depth.
// Expose queue sizes and affected petition IDs only, never provider or donor data.
async function queueCounts() {
  const { rows } = await write<Counts>(sql`/* adminQueueCounts */
    SELECT
      (SELECT count(*)::int FROM (SELECT id FROM payment_charges
        WHERE state='uncertain' AND claimed_at < now() - interval '5 minutes' LIMIT 101) overdue) AS uncertain,
      (SELECT count(*)::int FROM (SELECT id FROM payment_charges
        WHERE state='submitted' LIMIT 101) awaiting) AS submitted,
      (SELECT count(*)::int FROM (SELECT petition_id FROM collection_requests
        WHERE dispatched_at IS NULL LIMIT 101) waiting) AS "pendingDispatch",
      (SELECT count(*)::int FROM (SELECT id FROM fulfillment_submissions
        WHERE resolution IS NULL LIMIT 101) pending) AS fulfillment,
      (SELECT count(*)::int FROM (SELECT id FROM content_reports
        WHERE resolution IS NULL LIMIT 101) pending) AS reports,
      (SELECT count(*)::int FROM (SELECT id FROM charity_applications
        WHERE approved_at IS NULL AND rejected_at IS NULL AND revoked_at IS NULL LIMIT 101) pending) AS charities,
      (SELECT count(*)::int FROM (SELECT id FROM view_pending_grants
        WHERE (approved_at IS NULL OR stale)
          AND NOT EXISTS (SELECT 1 FROM grant_transfers WHERE grant_request_id=view_pending_grants.id)
        LIMIT 101) pending) AS grants,
      (SELECT count(*)::int FROM (SELECT id FROM view_pending_grants
        WHERE approved_at IS NOT NULL AND NOT stale
          AND NOT EXISTS (SELECT 1 FROM grant_transfers WHERE grant_request_id=view_pending_grants.id)
        LIMIT 101) ready) AS "approvedGrants",
      (SELECT count(*)::int FROM (SELECT id FROM view_pending_grants
        JOIN grant_transfers ON grant_request_id=id LIMIT 101) started) AS transfers,
      (SELECT count(*)::int FROM (SELECT id FROM processor_discrepancies
        WHERE resolved_at IS NULL LIMIT 101) unresolved) AS discrepancies,
      (SELECT count(*)::int FROM (SELECT charge_id FROM payment_notification_deliveries
        WHERE sent_at IS NULL AND claimed_at < CURRENT_TIMESTAMP - INTERVAL '15 minutes'
        LIMIT 101) unconfirmed) AS notices,
      (SELECT count(*)::int FROM (SELECT charge_id FROM view_payment_reviews LIMIT 101) pending) AS reviews,
      (SELECT count(*)::int FROM (SELECT id FROM vault_removals LIMIT 101) pending) AS removals,
      (SELECT count(*)::int FROM (SELECT id FROM vault_removals
        WHERE available_at <= statement_timestamp() LIMIT 101) due) AS "removalsDue",
      (SELECT count(*)::int FROM (SELECT id FROM vault_removals
        WHERE available_at > statement_timestamp() LIMIT 101) waiting) AS "removalsWaiting",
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
  const [counts, health, checks, sweeps, processor] = await Promise.all([
    queueCounts(),
    queueHealth(),
    statementChecks(cursor ?? null),
    sweepHealth(),
    processorCoverage(),
  ])
  return {
    processor,
    counts,
    sweeps,
    health,
    statements: checks.rows.map(({ post_id, checkedAt, stale, mismatch }) => ({
      petitionId: post_id,
      checkedAt,
      stale,
      mismatch,
    })),
    nextCursor: checks.nextCursor,
  }
}
