import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

type Progress = {
  supporters: string
  firstPledge: Date | null
  approved: Date | null
  requested: Date | null
  settled: Date | null
  granted: Date | null
}

// A supporter can pledge to several beneficiaries. Count people before joining ledger rows.
export async function petitionProgress(id: string) {
  const { rows } = await write<Progress>(sql`/* petitionProgress */
 SELECT support.total::text AS supporters, support.first_at AS "firstPledge",
   done.approved_at AS approved, request.requested_at AS requested,
   payments.settled, payments.granted
 FROM posts p
 LEFT JOIN petition_completions done ON done.petition_id=p.id
 LEFT JOIN collection_requests request ON request.petition_id=p.id
 CROSS JOIN (
   SELECT count(DISTINCT owner_user_id) AS total, min(pledged_at) AS first_at
   FROM card_pledges WHERE petition_id=${id}
 ) support
 CROSS JOIN (
   SELECT min(e.recorded_at) FILTER (WHERE e.kind='settlement') AS settled,
     min(e.recorded_at) FILTER (WHERE e.kind='payout') AS granted
   FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
   WHERE c.petition_id=${id}
 ) payments
 WHERE p.id=${id} AND p.type='petition'
 AND NOT EXISTS(SELECT 1 FROM hidden_posts WHERE post_id=p.id)
 `)
  return rows[0]
}
