import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { page, pageSize } from '../social/pagination.mts'

type PledgeRow = {
  id: string
  retryChargeId: string | null
  revision: string
  choices: { id: string; name: string }[]
  petitionId: string
  title: string | null
  charityId: string
  charityName: string
  refundedCents: string
  receiptReference: string | null
  settledAt: Date | null
  expiresAt: Date | null
  expired: boolean
  cardChangedAt: Date | null
  cardReminder: boolean
  currentCard: boolean
  pledgedAt: Date
  pledgedCents: string
  status: 'pledged' | 'approved' | 'ready' | 'submitted' | 'uncertain' | 'declined' | 'settled'
}

export async function pledgeHistory(
  ownerId: string,
  cursor?: string,
  history?: 'previous' | 'problems' | 'receipts',
) {
  const [at, petitionId, charityId] = cursor?.split('|') ?? []
  // The first read after a successful pledge must include the new row.
  const { rows } = await write<PledgeRow>(sql`/* memberPledgeHistory */
    SELECT concat_ws('|', (extract(epoch FROM p.pledged_at) * 1000000)::bigint, p.petition_id, p.charity_id) AS id,
           CASE WHEN c.state = 'declined' AND h.post_id IS NULL AND p.card_id <> a.card_id
             AND EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = p.charity_id)
             THEN c.id END AS "retryChargeId",
           (extract(epoch FROM GREATEST(p.pledged_at, change.changed_at)) * 1000000)::bigint::text AS revision,
           CASE WHEN done.petition_id IS NULL AND h.post_id IS NULL
             AND (deadline.expires_at IS NULL OR deadline.expires_at > statement_timestamp())
           THEN COALESCE((
             SELECT json_agg(json_build_object('id', beneficiary.id, 'name', beneficiary.name) ORDER BY beneficiary.name, beneficiary.id)
             FROM petition_charities pc
             JOIN verified_charities v ON v.charity_id = pc.charity_id
             JOIN topics beneficiary ON beneficiary.id = v.charity_id
             WHERE pc.petition_id = p.petition_id AND (pc.charity_id = p.charity_id OR NOT EXISTS (
               SELECT 1 FROM card_pledges taken WHERE taken.owner_user_id = p.owner_user_id
                 AND taken.petition_id = p.petition_id AND taken.charity_id = pc.charity_id
             ))
           ), '[]'::json) ELSE '[]'::json END AS choices,
           p.petition_id AS "petitionId", CASE WHEN h.post_id IS NULL THEN post.title END AS title,
           p.charity_id AS "charityId", t.name AS "charityName", p.pledged_at AS "pledgedAt",
           COALESCE(method.remind_at <= statement_timestamp(), false) AS "cardReminder",
           change.changed_at AS "cardChangedAt", p.card_id IS NOT DISTINCT FROM a.card_id AS "currentCard",
           p.usd_minor_units::text AS "pledgedCents", deadline.expires_at AS "expiresAt",
           done.petition_id IS NULL AND COALESCE(deadline.expires_at <= statement_timestamp(), false) AS expired,
           (SELECT COALESCE(SUM(refund.usd_minor_units), 0)::text FROM payment_entries refund
             WHERE refund.charge_id = c.id AND refund.kind = 'refund') AS "refundedCents",
           CASE WHEN e.id IS NOT NULL THEN c.id END AS "receiptReference", e.recorded_at AS "settledAt",
           COALESCE(c.state::text, CASE WHEN o.petition_id IS NOT NULL THEN 'ready'
             WHEN done.petition_id IS NOT NULL THEN 'approved' ELSE 'pledged' END) AS status
    FROM card_pledges p
    JOIN posts post ON post.id = p.petition_id
    JOIN topics t ON t.id = p.charity_id
    LEFT JOIN pledge_card_changes change ON change.owner_user_id = p.owner_user_id
      AND change.petition_id = p.petition_id AND change.charity_id = p.charity_id
    LEFT JOIN user_active_cards a ON a.user_id = p.owner_user_id
    LEFT JOIN card_reminders method ON method.owner_user_id=p.owner_user_id AND method.card_id=p.card_id
    LEFT JOIN hidden_posts h ON h.post_id = p.petition_id
    LEFT JOIN petition_deadlines deadline ON deadline.petition_id = p.petition_id
    LEFT JOIN petition_completions done ON done.petition_id = p.petition_id
    LEFT JOIN collection_requests o ON o.petition_id = p.petition_id
    LEFT JOIN payment_charges c ON c.owner_user_id = p.owner_user_id AND c.petition_id = p.petition_id AND c.charity_id = p.charity_id AND c.state <> 'replaced'
    LEFT JOIN payment_entries e ON e.charge_id = c.id AND e.kind = 'settlement' AND c.state = 'settled'
    WHERE p.owner_user_id = ${ownerId}
      AND CASE ${history ?? 'all'}::text
        WHEN 'receipts' THEN e.id IS NOT NULL
        WHEN 'problems' THEN c.state IN ('declined','uncertain')
        WHEN 'previous' THEN a.card_id<>p.card_id AND done.petition_id IS NULL AND h.post_id IS NULL
          AND (deadline.expires_at IS NULL OR deadline.expires_at>statement_timestamp())
          AND EXISTS (SELECT 1 FROM verified_charities v WHERE v.charity_id=p.charity_id)
        ELSE true END
      AND (${at ?? null}::bigint IS NULL OR (p.pledged_at, p.petition_id, p.charity_id) <
        (TIMESTAMPTZ 'epoch' + ${at ?? null}::bigint * INTERVAL '1 microsecond',
         ${petitionId ?? null}::uuid, ${charityId ?? null}::uuid))
    ORDER BY p.pledged_at DESC, p.petition_id DESC, p.charity_id DESC
    LIMIT ${pageSize + 1}
  `)
  const { items, nextCursor } = page(rows)
  return {
    pledges: items.map(({ id: _cursor, ...pledge }) => pledge),
    nextCursor,
    hasNextPage: nextCursor !== null,
  }
}
