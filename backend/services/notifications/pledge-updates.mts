import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

type Update = {
  petitionId: string
  title: string | null
  key: string
  charity: string
  kind: 'approved' | 'submitted' | 'declined' | 'uncertain' | 'settlement' | 'refund' | 'payout'
  occurredAt: Date
  cents: string | null
}

// Private financial updates are derived from durable records and survive social inbox cleanup.
export async function pledgeUpdates(viewer: string, cursor?: string) {
  const [at, petition, charity, entry] = cursor?.split('|') ?? []
  const limit = 20
  const { rows } = await write<Update>(sql`/* pledgeUpdates */
 WITH activity AS (
   SELECT p.petition_id, p.charity_id, 'approved'::text AS kind, done.approved_at AS at,
           NULL::bigint AS amount, p.petition_id AS entry
    FROM card_pledges p JOIN petition_completions done ON done.petition_id=p.petition_id
    WHERE p.owner_user_id=${viewer}
   UNION ALL
   SELECT c.petition_id,c.charity_id,CASE WHEN c.state='replaced' THEN 'declined' ELSE c.state::text END,
           coalesce(c.claimed_at,r.requested_at),NULL,c.id
    FROM payment_charges c JOIN collection_requests r ON r.petition_id=c.petition_id
    WHERE c.owner_user_id=${viewer} AND c.state IN ('declined','uncertain','submitted','replaced')
   UNION ALL
   SELECT c.petition_id,c.charity_id,e.kind::text,e.recorded_at,e.usd_minor_units,e.id
    FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
    WHERE c.owner_user_id=${viewer} AND e.kind IN ('settlement','refund','payout')
 ), recent AS (
   SELECT petition_id,charity_id,kind,at,amount,entry FROM activity
   WHERE (${at ?? null}::bigint IS NULL OR (at,petition_id,charity_id,entry) <
      (TIMESTAMPTZ 'epoch' + ${at ?? null}::bigint * INTERVAL '1 microsecond',
       ${petition ?? null}::uuid, ${charity ?? null}::uuid, ${entry ?? null}::uuid))
   ORDER BY at DESC,petition_id DESC,charity_id DESC,entry DESC LIMIT ${limit + 1}
 )
 SELECT concat_ws('|',(extract(epoch FROM event.at)*1000000)::bigint,event.petition_id,event.charity_id,event.entry) AS key,
   event.petition_id AS "petitionId", CASE WHEN hidden.post_id IS NULL THEN post.title END AS title,
   charity.name AS charity, event.kind, event.at AS "occurredAt", event.amount::text AS cents
 FROM recent event
 JOIN posts post ON post.id=event.petition_id
 JOIN topics charity ON charity.id=event.charity_id
 LEFT JOIN hidden_posts hidden ON hidden.post_id=event.petition_id
 ORDER BY event.at DESC,event.petition_id DESC,event.charity_id DESC,event.entry DESC
 LIMIT ${limit + 1}
 `)
  return {
    updates: rows.slice(0, limit),
    nextUpdateCursor: rows.length > limit ? rows[limit - 1].key : null,
  }
}
