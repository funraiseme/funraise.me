import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type Health = {
  nextStartAt: Date
  lastAttemptAt: Date | null
  lastCheckedAt: Date | null
  lastAttemptComplete: boolean | null
}

type Issue = {
  id: string
  reference: string
  kind: 'settlement' | 'refund'
  expectedCents: string
  firstSeenAt: Date
  lastSeenAt: Date
  resolvedAt: Date | null
  note: string | null
}

export async function processorCoverage() {
  const {
    rows: [checkpoint],
  } = await write<Health>(sql`/* processorHealth */
    SELECT next_start_at AS "nextStartAt",last_attempt_at AS "lastAttemptAt",
      last_checked_at AS "lastCheckedAt",is_complete AS "lastAttemptComplete"
    FROM processor_report_checkpoints LEFT JOIN processor_report_statuses ON checkpoint_provider=provider WHERE provider='braintree_sandbox'
  `)
  const rollingStart = Math.floor(Date.now() / 60_000) - 15 - 1440
  return {
    nextStartAt: checkpoint?.nextStartAt.toISOString() ?? null,
    lastAttemptAt: checkpoint?.lastAttemptAt?.toISOString() ?? null,
    lastCheckedAt: checkpoint?.lastCheckedAt?.toISOString() ?? null,
    lastAttemptComplete: checkpoint?.lastAttemptComplete ?? null,
    backlogMinutes: checkpoint
      ? Math.max(0, rollingStart - checkpoint.nextStartAt.getTime() / 60_000)
      : null,
  }
}

export async function processorHealth(cursor?: string, resolved = false) {
  const coverage = await processorCoverage()
  const { rows } = await write<Issue>(sql`/* processorIssues */
    SELECT id,event_reference AS reference,kind,expected_minor_units::text AS "expectedCents",
      first_seen_at AS "firstSeenAt",last_seen_at AS "lastSeenAt",resolved_at AS "resolvedAt",note
    FROM processor_discrepancies WHERE (resolved_at IS NOT NULL)=${resolved}
      AND id<coalesce(${cursor ?? null}::uuid,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
    ORDER BY id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return {
    ...coverage,
    items: items.map(row => ({
      id: row.id,
      reference: row.reference,
      kind: row.kind,
      expectedCents: row.expectedCents,
      note: row.note,
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
    })),
    nextCursor,
  }
}

export async function resolveProcessorIssue(adminId: string, id: string, note: string) {
  const outcome = note.trim()
  if (!outcome || outcome.length > 500) return false
  // lock-reason: prevents: losing administrator authority during resolution; writer: bootstrapAdmin.
  const result = await write(sql`/* resolveProcessorIssue */
    WITH actor AS (
      SELECT id FROM users u WHERE id=${adminId} AND role='admin'
        AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id=u.id)
      FOR SHARE
    ), changed AS (
      UPDATE processor_discrepancies d SET resolved_at=clock_timestamp(), note=${outcome}
      FROM actor a WHERE d.id=${id} AND d.resolved_at IS NULL
      RETURNING d.id,a.id AS operator_key
    )
    INSERT INTO admin_decision_events(decision,operator_key,record_key)
    SELECT 'resolve_processor_issue',operator_key,id FROM changed
  `)
  return result.rowCount === 1
}
