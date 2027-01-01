import sql from 'sql-template-strings'
import { beginTransaction, type TransactionQuery, write } from '../../data-stores/psql/index.mts'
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

type PledgeFilter =
  | 'previous'
  | 'problems'
  | 'receipts'
  | 'active'
  | 'expiring'
  | 'processing'
  | 'expired'

export async function pledgeDashboard(ownerId: string, cursor?: string, history?: PledgeFilter) {
  await using tx = await beginTransaction()
  await tx(
    sql`/* pledgeDashboardSnapshot */ SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`,
  )
  const dashboard = await readDashboard(tx, ownerId, cursor, history)
  await tx.commit()
  return dashboard
}

// The page and the all-page totals share a single connection and snapshot.
async function readDashboard(
  tx: TransactionQuery,
  ownerId: string,
  cursor?: string,
  history?: PledgeFilter,
) {
  const result = await pledgeHistory(ownerId, cursor, history, tx)
  return { ...result, overview: await pledgeOverview(tx, ownerId) }
}

export async function pledgeHistory(
  ownerId: string,
  cursor?: string,
  history?: PledgeFilter,
  tx?: TransactionQuery,
) {
  const [at, petitionId, charityId] = cursor?.split('|') ?? []
  // The first read after a successful pledge must include the new row.
  const query = sql`/* memberPledgeHistory */
    SELECT concat_ws('|', (extract(epoch FROM p.pledged_at) * 1000000)::bigint, p.petition_id, p.charity_id) AS id,
           CASE WHEN c.state = 'declined' AND h.post_id IS NULL AND p.card_id <> a.card_id
             AND EXISTS (SELECT 1 FROM verified_charities WHERE charity_id = p.charity_id)
             THEN c.id END AS "retryChargeId",
           (extract(epoch FROM GREATEST(p.pledged_at, change.changed_at)) * 1000000)::bigint::text AS revision,
           CASE WHEN done.petition_id IS NULL AND h.post_id IS NULL
             AND (deadline.expires_at IS NULL OR deadline.expires_at > now())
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
           COALESCE(method.remind_at <= now(), false) AS "cardReminder",
           change.changed_at AS "cardChangedAt", p.card_id IS NOT DISTINCT FROM a.card_id AS "currentCard",
           p.usd_minor_units::text AS "pledgedCents", deadline.expires_at AS "expiresAt",
           done.petition_id IS NULL AND COALESCE(deadline.expires_at <= now(), false) AS expired,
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
        WHEN 'active' THEN done.petition_id IS NULL AND (deadline.expires_at IS NULL OR deadline.expires_at > now())
        WHEN 'expiring' THEN done.petition_id IS NULL AND deadline.expires_at > now()
          AND deadline.expires_at <= now() + INTERVAL '720 hours'
        WHEN 'expired' THEN done.petition_id IS NULL AND deadline.expires_at <= now()
        WHEN 'processing' THEN done.petition_id IS NOT NULL AND (c.state IS NULL OR c.state IN ('ready','submitted'))
        WHEN 'receipts' THEN e.id IS NOT NULL
        WHEN 'problems' THEN c.state IN ('declined','uncertain')
        WHEN 'previous' THEN a.card_id<>p.card_id AND done.petition_id IS NULL AND h.post_id IS NULL
          AND (deadline.expires_at IS NULL OR deadline.expires_at>now())
          AND EXISTS (SELECT 1 FROM verified_charities v WHERE v.charity_id=p.charity_id)
        ELSE true END
      AND (${at ?? null}::bigint IS NULL OR (p.pledged_at, p.petition_id, p.charity_id) <
        (TIMESTAMPTZ 'epoch' + ${at ?? null}::bigint * INTERVAL '1 microsecond',
         ${petitionId ?? null}::uuid, ${charityId ?? null}::uuid))
    ORDER BY p.pledged_at DESC, p.petition_id DESC, p.charity_id DESC
    LIMIT ${pageSize + 1}
  `
  const { rows } = tx ? await tx<PledgeRow>(query) : await write<PledgeRow>(query)
  const { items, nextCursor } = page(rows)
  return {
    pledges: items.map(({ id: _cursor, ...pledge }) => pledge),
    nextCursor,
    hasNextPage: nextCursor !== null,
  }
}

type SummaryRow = {
  instant: string
  petition: string
  charity: string
  cents: string
  bucket: Exclude<PledgeFilter, 'previous' | 'expiring'> | null
  expiring: boolean
}

function total() {
  return { count: 0, cents: '0' }
}

function addTotal(group: ReturnType<typeof total>, cents: string) {
  group.count += 1
  group.cents = String(BigInt(group.cents) + BigInt(cents))
}

// Use the owner history index and keep microseconds across batches. Expiring
// is a subset of active commitments. Receipts show the original gross payment.
async function pledgeOverview(tx: TransactionQuery, ownerId: string) {
  const overview = {
    active: total(),
    expiring: total(),
    expired: total(),
    processing: total(),
    problems: total(),
    receipts: total(),
  }
  async function accumulate(key?: SummaryRow): Promise<void> {
    const { rows } = await tx<SummaryRow>(sql`/* memberPledgeOverview */
      SELECT p.pledged_at::text AS instant, p.petition_id AS petition, p.charity_id AS charity,
        p.usd_minor_units::text AS cents,
        CASE WHEN e.id IS NOT NULL THEN 'receipts'
          WHEN c.state IN ('declined','uncertain') THEN 'problems'
          WHEN done.petition_id IS NOT NULL AND (c.state IS NULL OR c.state IN ('ready','submitted')) THEN 'processing'
          WHEN done.petition_id IS NULL AND deadline.expires_at <= now() THEN 'expired'
          WHEN done.petition_id IS NULL THEN 'active' END AS bucket,
        COALESCE(deadline.expires_at <= now() + INTERVAL '720 hours', false) AS expiring
      FROM card_pledges p
      LEFT JOIN petition_deadlines deadline ON deadline.petition_id = p.petition_id
      LEFT JOIN petition_completions done ON done.petition_id = p.petition_id
      LEFT JOIN payment_charges c ON c.owner_user_id = p.owner_user_id AND c.petition_id = p.petition_id
        AND c.charity_id = p.charity_id AND c.state <> 'replaced'
      LEFT JOIN payment_entries e ON e.charge_id = c.id AND e.kind = 'settlement' AND c.state = 'settled'
      WHERE p.owner_user_id = ${ownerId}
        AND (${key?.instant ?? null}::timestamptz IS NULL OR (p.pledged_at,p.petition_id,p.charity_id) <
          (${key?.instant ?? null}::timestamptz,${key?.petition ?? null}::uuid,${key?.charity ?? null}::uuid))
      ORDER BY p.pledged_at DESC,p.petition_id DESC,p.charity_id DESC LIMIT 500
    `)
    for (const row of rows) {
      if (row.bucket) addTotal(overview[row.bucket], row.cents)
      if (row.bucket === 'active' && row.expiring) addTotal(overview.expiring, row.cents)
    }
    if (rows.length === 500) await accumulate(rows[499])
  }
  await accumulate()
  return overview
}
