import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

type Update = {
  petitionId: string
  title: string | null
  key: string
  charity: string
  kind: 'approved' | 'declined' | 'uncertain' | 'settlement' | 'refund' | 'payout'
  occurredAt: Date
  cents: string | null
}

// Latest financial updates are derived from durable records and survive social inbox cleanup.
export async function pledgeUpdates(viewer: string) {
  const { rows } = await write<Update>(sql`/* pledgeUpdates */
 WITH recent AS (
   (SELECT p.petition_id, p.charity_id, 'approved'::text AS kind, done.approved_at AS at,
           NULL::bigint AS amount, NULL::uuid AS entry
    FROM card_pledges p JOIN petition_completions done ON done.petition_id=p.petition_id
    WHERE p.owner_user_id=${viewer}
    ORDER BY done.approved_at DESC,p.petition_id,p.charity_id LIMIT 20)
   UNION ALL
   (SELECT c.petition_id,c.charity_id,c.state::text,coalesce(c.claimed_at,r.requested_at),NULL,NULL
    FROM payment_charges c JOIN collection_requests r ON r.petition_id=c.petition_id
    WHERE c.owner_user_id=${viewer} AND c.state IN ('declined','uncertain')
    ORDER BY coalesce(c.claimed_at,r.requested_at) DESC,c.petition_id,c.charity_id LIMIT 20)
   UNION ALL
   (SELECT c.petition_id,c.charity_id,e.kind::text,e.recorded_at,e.usd_minor_units,e.id
    FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
    WHERE c.owner_user_id=${viewer} AND e.kind IN ('settlement','refund','payout')
    ORDER BY e.recorded_at DESC,e.id DESC LIMIT 20)
 )
 SELECT concat_ws('/',event.petition_id,event.charity_id,event.kind,event.entry) AS key,
   event.petition_id AS "petitionId", CASE WHEN hidden.post_id IS NULL THEN post.title END AS title,
   charity.name AS charity, event.kind, event.at AS "occurredAt", event.amount::text AS cents
 FROM recent event
 JOIN posts post ON post.id=event.petition_id
 JOIN topics charity ON charity.id=event.charity_id
 LEFT JOIN hidden_posts hidden ON hidden.post_id=event.petition_id
 ORDER BY event.at DESC, event.entry DESC NULLS LAST, event.kind DESC,event.petition_id,event.charity_id
 LIMIT 20
 `)
  return rows
}
