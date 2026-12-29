import type { RegistryEvidence } from './registry.mts'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type Charity = {
  registry: RegistryEvidence
  id: string
  name: string
  legalName: string | null
  ein: string | null
  verifiedAt: string
  revision: string
  due: boolean
}

export async function eligibility(cursor?: string, dueOnly = false) {
  const { rows } = await write<Charity>(sql`/* monitorEligibility */
  SELECT v.charity_id AS id,t.name,a.legal_name AS "legalName",a.ein,r.registry,
    v.verified_at AS "verifiedAt", (extract(epoch FROM v.verified_at)*1000000)::bigint::text AS revision,
    v.verified_at <= now()-interval '90 days' AS due
  FROM verified_charities v JOIN topics t ON t.id=v.charity_id
  LEFT JOIN charity_applications a ON a.charity_id=v.charity_id AND a.approved_at IS NOT NULL AND a.revoked_at IS NULL
  LEFT JOIN view_charity_registry r ON r.charity_application_id = a.id
  WHERE (${cursor ?? null}::uuid IS NULL OR v.charity_id < ${cursor ?? null})
    AND (NOT ${dueOnly} OR v.verified_at <= now()-interval '90 days')
  ORDER BY v.charity_id DESC LIMIT ${pageSize + 1}
 `)
  return page(rows)
}

export async function reverify(operator: string, charity: string, revision: string) {
  const result = await write(sql`/* reverifyCharity */
  WITH renewed AS (
   UPDATE verified_charities v SET verified_at=clock_timestamp(),verified_by_id=${operator}
   FROM charity_applications a
   WHERE v.charity_id=${charity} AND a.charity_id=v.charity_id AND a.approved_at IS NOT NULL
     AND a.revoked_at IS NULL AND a.submitted_by_id<>${operator}
     AND (extract(epoch FROM v.verified_at)*1000000)::bigint=${revision}::bigint
     AND EXISTS(SELECT 1 FROM users WHERE id=${operator} AND role='admin')
     AND NOT EXISTS(SELECT 1 FROM user_suspensions WHERE user_id=${operator})
   RETURNING v.charity_id
  )
  INSERT INTO admin_decision_events(decision,operator_key,record_key)
  SELECT 'reverify_charity',${operator},charity_id FROM renewed
 `)
  return result.rowCount === 1
}
