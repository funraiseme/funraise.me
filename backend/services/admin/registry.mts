import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { publication } from './publication.mts'

export type RegistryEvidence = {
  modified: string
  checked: string
  digest: string
  stale: boolean
  name: string | null
  codes: string | null
} | null

type Applicant = { id: string; ein: string }

async function pending() {
  const { rows } = await write<Applicant>(sql`/* pendingRegistryChecks */
    SELECT a.id, a.ein FROM charity_applications a
    LEFT JOIN charity_registry_checks r ON r.charity_application_id = a.id
    WHERE a.rejected_at IS NULL AND a.revoked_at IS NULL
      AND (r.checked_at IS NULL OR r.checked_at < now() - interval '7 days')
    ORDER BY r.checked_at NULLS FIRST, a.id LIMIT 5000
  `)
  return rows
}

async function compare(applicants: Applicant[], load: typeof publication) {
  const { modified, digest, matches } = await load(new Set(applicants.map(row => row.ein)))
  const evidence = applicants.map(({ id, ein }) => {
    const match = matches.get(ein)
    return { id, ein, name: match?.name, codes: match?.codes }
  })
  // Recheck identity and lifecycle after the download. Concurrent workers must
  // never replace newer evidence with an older or conflicting archive.
  await write(sql`/* compareCharityRegistry */
    INSERT INTO charity_registry_checks AS r
      (charity_application_id, source_modified_at, archive_digest, registered_name, deductibility_codes)
    SELECT a.id, ${modified}, ${digest}, x.name, x.codes
    FROM jsonb_to_recordset(${JSON.stringify(evidence)}::jsonb) AS x(id uuid, ein text, name text, codes text)
    JOIN charity_applications a ON a.id = x.id AND a.ein = x.ein
    WHERE a.revoked_at IS NULL AND a.rejected_at IS NULL
    ORDER BY a.id
    ON CONFLICT (charity_application_id) DO UPDATE
      SET source_modified_at = excluded.source_modified_at, archive_digest = excluded.archive_digest,
        registered_name = excluded.registered_name, deductibility_codes = excluded.deductibility_codes,
        checked_at = excluded.checked_at
      WHERE r.source_modified_at < excluded.source_modified_at
        OR (r.source_modified_at = excluded.source_modified_at AND r.archive_digest = excluded.archive_digest)
  `)
}

export async function checkCharityRegistry(_cursor: string | null, load = publication) {
  if (process.env.FUNRAISE_PREVIEW === '1') return null
  const rows = await pending()
  if (rows.length) await compare(rows, load)
  return null
}
