import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

type Entry = { category: string; id: string; secondary: string; fields: Record<string, unknown> }

// Single statement per page. Select personal fields explicitly, excluding provider
// identifiers, payment credentials, session material and other people's text.
export async function exportAccount(userId: string, after?: string) {
  const [category, id, secondary] = after?.split('|') ?? []
  const { rows } = await write<Entry>(sql`/* personalRecords */
    WITH records(category, id, secondary, fields) AS (
      SELECT 'account', e.user_id, e.user_id,
        jsonb_build_object('email', e.address, 'locale', e.locale, 'name', p.name,
          'createdAt', p.created_at, 'verifiedAt', e.verified_at,
          'remindersEnabledAt', n.reminders_enabled_at, 'expirationsEnabledAt', n.expirations_enabled_at)
      FROM user_emails e JOIN user_profiles p USING (user_id)
      LEFT JOIN notification_preferences n ON n.user_email_id = e.user_id
      WHERE e.user_id = ${userId}
      UNION ALL
      SELECT 'post', p.id, p.id, jsonb_build_object('type',p.type,'title',p.title,
        'body',d.body,'rating',d.rating,'topicId',d.topic_id,'createdAt',d.created_at)
      FROM posts p LEFT JOIN post_details d ON d.post_id=p.id WHERE p.author_user_id=${userId}
      UNION ALL
      SELECT 'reply', id, id, jsonb_build_object('postId',post_id,'body',body,'createdAt',created_at)
      FROM post_replies WHERE author_user_id=${userId}
      UNION ALL
      SELECT 'following', followed_user_id, followed_user_id, jsonb_build_object('userId',followed_user_id)
      FROM user_follows WHERE follower_user_id=${userId}
      UNION ALL
      SELECT 'report', id, id, jsonb_build_object('postId',post_id,'replyId',reply_id,'reason',reason,'createdAt',created_at)
      FROM content_reports WHERE reporter_user_id=${userId}
      UNION ALL
      SELECT 'submission', id, id, jsonb_build_object('petitionId',petition_id,'kind',kind,'body',body,'createdAt',created_at)
      FROM fulfillment_submissions WHERE submitted_by_id=${userId}
      UNION ALL
      SELECT 'application', id, id, jsonb_build_object('charityId',charity_id,'legalName',legal_name,
        'website',website,'evidence',evidence,'createdAt',created_at)
      FROM charity_applications WHERE submitted_by_id=${userId}
      UNION ALL
      SELECT 'pledge', p.petition_id, p.charity_id, jsonb_build_object('charityId',p.charity_id,
        'usdCents',p.usd_minor_units::text,'pledgedAt',p.pledged_at,'cardChangedAt',h.changed_at,
        'paymentState',c.state,'settledAt',e.recorded_at)
      FROM card_pledges p LEFT JOIN pledge_card_changes h USING (owner_user_id,petition_id,charity_id)
      LEFT JOIN payment_charges c USING (owner_user_id,petition_id,charity_id)
      LEFT JOIN payment_entries e ON e.charge_id=c.id AND e.kind='settlement'
      WHERE p.owner_user_id=${userId} AND c.state IS DISTINCT FROM 'replaced'
      UNION ALL
      SELECT 'cancellation', id, id, jsonb_build_object('petitionId',petition_id,'charityId',charity_id,
        'usdCents',usd_minor_units::text,'pledgedAt',pledged_at,'canceledAt',revoked_at)
      FROM revoked_pledges WHERE owner_user_id=${userId}
      UNION ALL
      SELECT 'payment', e.id,e.id,jsonb_build_object('petitionId',c.petition_id,'charityId',c.charity_id,
        'kind',e.kind,'usdCents',e.usd_minor_units::text,'recordedAt',e.recorded_at)
      FROM payment_charges c JOIN payment_entries e ON e.charge_id=c.id
      WHERE c.owner_user_id=${userId} AND e.kind IN ('settlement','refund')
    )
    SELECT category,id,secondary,fields FROM records
    WHERE (${category ?? null}::text IS NULL OR (category,id,secondary) > (${category ?? null},${id ?? null}::uuid,${secondary ?? null}::uuid))
    ORDER BY category,id,secondary LIMIT 101
  `)
  const last = rows[99]
  return {
    accountId: userId,
    records: rows
      .slice(0, 100)
      .map(row => ({ category: row.category, id: row.id, fields: row.fields })),
    nextCursor: rows.length > 100 ? [last.category, last.id, last.secondary].join('|') : null,
  }
}
