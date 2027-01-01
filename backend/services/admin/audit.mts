import sql from 'sql-template-strings'
import { write, type TransactionQuery } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type Event = {
  id: string
  occurredAt: Date
  actor: string
  subject: string
  decision: string
}

export async function decisions(cursor?: string, access = false) {
  const { rows } = await write<Event>(sql`/* adminDecisions */
    SELECT id, occurred_at AS "occurredAt", decision,
      operator_key AS actor, COALESCE(record_key::text, permission_role::text, review_type::text) AS subject
    FROM admin_decision_events
    WHERE (${cursor ?? null}::uuid IS NULL OR id < ${cursor ?? null})
      AND (NOT ${access} OR decision IN ('bootstrap_admin','grant_admin','revoke_admin','role_member','role_staff','role_moderator','suspend','restore'))
    ORDER BY id DESC LIMIT ${pageSize + 1}
  `)
  return page(rows)
}

type Authorization =
  `${'request' | 'approve' | 'cancel'}_${'grant' | 'dispute_release' | 'refund_release'}`

// Call only after the guarded mutation succeeds and before committing its transaction.
export async function recordAuthorization(
  tx: TransactionQuery,
  actor: string,
  decision: Authorization,
  subject: string,
) {
  await tx(
    `/* recordAuthorization */
    WITH recorded AS (
      INSERT INTO admin_decision_events (decision, operator_key, record_key)
      VALUES ($1, $2::uuid, $3::uuid)
      RETURNING id, decision, operator_key
    )
    INSERT INTO financial_authorizations (event_id, role_version)
    SELECT r.id, COALESCE(v.role_version, 0)
    FROM recorded r LEFT JOIN user_role_versions v ON v.user_id = r.operator_key
    WHERE r.decision IN ('request_grant','approve_grant','request_dispute_release','request_refund_release')
  `,
    [decision, actor, subject],
  )
}
