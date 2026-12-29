import type { RegistryEvidence } from '../admin/registry.mts'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from './pagination.mts'

export const charityLimits = { legalName: 180, website: 2048, evidence: 2000, reason: 500 }
type Details = { legalName: string; ein: string; website: string; evidence: string }
type Application = Details & {
  registry: RegistryEvidence
  own: boolean
  id: string
  charityId: string
  name: string
  createdAt: Date
}

export async function submitApplication(actorId: string, charityId: string, details: Details) {
  const { rows } = await write<{ id: string }>(sql`/* submitCharityApplication */
    INSERT INTO charity_applications (charity_id, submitted_by_id, legal_name, ein, website, evidence)
    SELECT id, ${actorId}, ${details.legalName}, ${details.ein}, ${details.website}, ${details.evidence}
    FROM topics WHERE id = ${charityId} AND type = 'charity'
      AND NOT EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = ${charityId})
      AND NOT EXISTS (
        SELECT 1 FROM charity_applications previous WHERE previous.charity_id = ${charityId}
          AND previous.approved_at IS NOT NULL AND previous.ein <> ${details.ein}
      )
    ON CONFLICT (charity_id) WHERE rejected_at IS NULL AND revoked_at IS NULL DO NOTHING
    RETURNING id
  `)
  return rows[0]
}

export async function applicationStatus(charityId: string, actorId: string | null) {
  const { rows } = await write<{
    pending: boolean
    rejectionReason: string | null
    profile: Omit<Details, 'evidence'> | null
  }>(sql`/* charityApplicationStatus */
    SELECT a.reviewed_by_id IS NULL AS pending,
      CASE WHEN a.submitted_by_id = ${actorId} THEN a.rejection_reason END AS "rejectionReason",
      CASE WHEN v.charity_id IS NOT NULL AND a.approved_at IS NOT NULL AND a.revoked_at IS NULL
        THEN json_build_object('legalName', a.legal_name, 'ein', a.ein, 'website', a.website) END AS profile
    FROM charity_applications a
    LEFT JOIN verified_charities v ON v.charity_id = a.charity_id
    WHERE a.charity_id = ${charityId} ORDER BY a.id DESC LIMIT 1
  `)
  return { ...rows[0], limits: charityLimits }
}

export async function pendingApplications(actorId: string, cursor?: string) {
  const { rows } = await write<Application>(sql`/* pendingCharityApplications */
    SELECT a.id, a.submitted_by_id = ${actorId} AS own, a.charity_id AS "charityId", t.name, a.legal_name AS "legalName", a.ein,
      a.website, a.evidence, r.registry, a.created_at AS "createdAt"
    FROM charity_applications a JOIN topics t ON t.id = a.charity_id
    LEFT JOIN view_charity_registry r ON r.charity_application_id = a.id
    WHERE a.reviewed_by_id IS NULL AND (${cursor ?? null}::uuid IS NULL OR a.id < ${cursor ?? null})
      AND EXISTS (SELECT 1 FROM users WHERE id = ${actorId} AND role = 'admin')
    ORDER BY a.id DESC LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return { applications: items, nextCursor, reasonLimit: charityLimits.reason }
}

export async function reviewApplication(
  actorId: string,
  id: string,
  rejectionReason: string | null,
) {
  try {
    const result = await write(sql`/* reviewCharityApplication */
      WITH decision AS (
        UPDATE charity_applications SET reviewed_by_id = ${actorId}, rejection_reason = ${rejectionReason},
          approved_at = CASE WHEN ${rejectionReason === null} THEN now() END,
          rejected_at = CASE WHEN ${rejectionReason !== null} THEN now() END
        WHERE id = ${id} AND reviewed_by_id IS NULL
          AND (${rejectionReason !== null} OR submitted_by_id <> ${actorId})
          AND EXISTS (SELECT 1 FROM users WHERE id = ${actorId} AND role = 'admin')
        RETURNING charity_id, approved_at
      ), approval AS (
        INSERT INTO verified_charities (charity_id, verified_by_id)
        SELECT charity_id, ${actorId} FROM decision WHERE approved_at IS NOT NULL
      )
      INSERT INTO admin_decision_events (decision, operator_key, record_key)
      SELECT ${rejectionReason === null ? 'verify_charity' : 'reject_charity'},
        ${actorId}::uuid, ${id}::uuid FROM decision
    `)
    return result.rowCount === 1
  } catch (err) {
    if (
      err instanceof Error &&
      'constraint' in err &&
      err.constraint === 'uq_charity_applications__approved_ein'
    )
      return false
    throw err
  }
}

export async function revokeCharity(actorId: string, charityId: string) {
  const result = await write(sql`/* revokeCharityVerification */
    WITH removed AS (
      DELETE FROM verified_charities WHERE charity_id = ${charityId}
        AND EXISTS (SELECT 1 FROM users WHERE id = ${actorId} AND role = 'admin')
      RETURNING charity_id
    ), revoked AS (
      UPDATE charity_applications SET revoked_at = now(), revoked_by_id = ${actorId}
      WHERE charity_id = ${charityId} AND EXISTS (SELECT 1 FROM removed) AND approved_at IS NOT NULL AND revoked_at IS NULL
    )
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'revoke_charity', ${actorId}::uuid, charity_id FROM removed
  `)
  return result.rowCount === 1
}
