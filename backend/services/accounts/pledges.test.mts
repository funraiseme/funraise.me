import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { pageSize } from '../social/pagination.mts'
import { withdrawnPledges } from './withdrawn-pledges.mts'
import { pledgeDashboard, pledgeHistory } from './pledges.mts'

const supporter = crypto.randomUUID()
const charity = crypto.randomUUID()
const card = crypto.randomUUID()

async function seedHistory(count = pageSize + 1) {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-')) {
    throw new Error('History tests require a disposable database')
  }
  await using tx = await beginTransaction()
  await tx(sql`/* seedHistorySupporter */
    INSERT INTO users (id) VALUES (${supporter})`)
  await tx(sql`/* seedHistoryCard */
    INSERT INTO saved_cards (owner_user_id, id) VALUES (${supporter}, ${card})`)
  await tx(sql`/* seedHistoryCharity */
    INSERT INTO topics (id, type, name) VALUES (${charity}, 'charity', 'History fixture')`)
  await tx(sql`/* seedHistoryPledges */
    WITH petitions AS (
      INSERT INTO posts (type, author_user_id, title, first_charity_id)
      SELECT 'petition', ${supporter}, 'History test', ${charity}
      FROM generate_series(1, ${count})
      RETURNING id
    ), options AS (
      INSERT INTO petition_charities (petition_id, charity_id)
      SELECT id, ${charity} FROM petitions RETURNING petition_id
    )
    INSERT INTO card_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at)
    SELECT ${supporter}, ${card}, petition_id, ${charity}, 115, '2026-10-05T16:28:01.000019Z' FROM options`)
  await tx.commit()
}

async function clearHistory() {
  await using tx = await beginTransaction()
  await tx(
    sql`/* clearHistoryPledges */ DELETE FROM card_pledges WHERE owner_user_id = ${supporter}`,
  )
  await tx(
    sql`/* clearHistoryWithdrawals */ DELETE FROM revoked_pledges WHERE owner_user_id = ${supporter}`,
  )
  await tx(sql`/* clearHistoryPetitions */ DELETE FROM posts WHERE author_user_id = ${supporter}`)
  await tx(sql`/* clearHistoryCard */ DELETE FROM saved_cards WHERE owner_user_id = ${supporter}`)
  await tx(sql`/* clearHistoryCharity */ DELETE FROM topics WHERE id = ${charity}`)
  await tx(sql`/* clearHistorySupporter */ DELETE FROM users WHERE id = ${supporter}`)
  await tx.commit()
}

test('history preserves microsecond boundaries and isolates owners across pages', async () => {
  await seedHistory()
  try {
    const first = await pledgeHistory(supporter)
    expect(first.pledges).toHaveLength(pageSize)
    expect(first.hasNextPage).toBe(true)
    expect(first.pledges[0]).toMatchObject({
      charityId: charity,
      pledgedCents: '115',
      status: 'pledged',
    })
    expect(first.pledges[0]).not.toHaveProperty('cardId')
    if (!first.nextCursor) throw new Error('Expected more pledges')
    const [last, other] = await Promise.all([
      pledgeHistory(supporter, first.nextCursor),
      pledgeHistory(crypto.randomUUID(), first.nextCursor),
    ])
    expect(last.pledges).toHaveLength(1)
    expect(last.hasNextPage).toBe(false)
    expect(last.nextCursor).toBeNull()
    expect(new Set([...first.pledges, ...last.pledges].map(item => item.petitionId)).size).toBe(
      pageSize + 1,
    )
    expect(other).toEqual({ pledges: [], hasNextPage: false, nextCursor: null })
  } finally {
    await clearHistory()
  }
})

test('dashboard covers every page and separates expired from expiring pledges', async () => {
  await seedHistory(501)
  try {
    await using tx = await beginTransaction()
    await tx(sql`/* seedDashboardDeadlines */
      INSERT INTO petition_deadlines (petition_id, expires_at)
      SELECT petition_id, now() + (row_number() OVER (ORDER BY petition_id) - 2) * INTERVAL '20 days'
      FROM card_pledges WHERE owner_user_id = ${supporter} ORDER BY petition_id LIMIT 4`)
    await tx.commit()
    const first = await pledgeDashboard(supporter, undefined, 'active')
    expect(first.pledges).toHaveLength(pageSize)
    expect(first.overview).toMatchObject({
      active: { count: 499, cents: '57385' },
      expiring: { count: 1, cents: '115' },
      expired: { count: 2, cents: '230' },
    })
    const soon = await pledgeDashboard(supporter, undefined, 'expiring')
    expect(soon.pledges).toMatchObject([{ expired: false, pledgedCents: '115' }])
    expect(soon.overview).toEqual(first.overview)
    const past = await pledgeHistory(supporter, undefined, 'expired')
    expect(past.pledges).toMatchObject([{ expired: true }, { expired: true }])
    const other = await pledgeDashboard(crypto.randomUUID())
    expect(other.overview.active).toEqual({ count: 0, cents: '0' })
  } finally {
    await clearHistory()
  }
})

test('withdrawn versions stay private and pageable across edits to the same open pledge', async () => {
  await seedHistory(1)
  try {
    await write(sql`/* seedWithdrawnPledges */
      INSERT INTO revoked_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units, pledged_at)
      SELECT owner_user_id, card_id, petition_id, charity_id, amount, pledged_at
      FROM card_pledges CROSS JOIN generate_series(1, ${pageSize + 1}) AS amounts(amount)
      WHERE owner_user_id = ${supporter}
    `)
    const first = await withdrawnPledges(supporter)
    expect(first.items).toHaveLength(pageSize)
    expect(first.hasNextPage).toBe(true)
    expect(first.items[0]).toEqual({
      id: expect.any(String),
      charityName: 'History fixture',
      pledgedCents: expect.any(String),
      title: 'History test',
      pledgedAt: expect.any(Date),
      withdrawnAt: expect.any(Date),
    })
    if (!first.nextCursor) throw new Error('Missing withdrawal cursor')
    const [last, other, current] = await Promise.all([
      withdrawnPledges(supporter, first.nextCursor),
      withdrawnPledges(crypto.randomUUID(), first.nextCursor),
      pledgeDashboard(supporter),
    ])
    expect(last).toMatchObject({ hasNextPage: false, nextCursor: null })
    expect(last.items).toHaveLength(1)
    expect(new Set([...first.items, ...last.items].map(row => row.pledgedCents))).toEqual(
      new Set(Array.from({ length: pageSize + 1 }, (_, i) => String(i + 1))),
    )
    expect(other).toEqual({ items: [], nextCursor: null, hasNextPage: false })
    expect(current.overview.active).toEqual({ count: 1, cents: '115' })
    await write(sql`/* hideWithdrawnPetition */
      WITH detail AS (
        INSERT INTO post_details (post_id, topic_id, body)
        VALUES (${current.pledges[0].petitionId}, ${charity}, 'Example') RETURNING post_id
      ), report AS (
        INSERT INTO content_reports (post_id, reporter_user_id, reason)
        SELECT post_id, ${supporter}, 'Hidden' FROM detail RETURNING post_id, id
      )
      INSERT INTO hidden_posts (post_id, report_id) SELECT post_id, id FROM report
    `)
    const hidden = await withdrawnPledges(supporter, first.nextCursor)
    expect(hidden.items).toEqual([{ ...last.items[0], title: null }])
  } finally {
    await write(sql`/* clearWithdrawnModeration */ DELETE FROM hidden_posts
      WHERE report_id IN (SELECT id FROM content_reports WHERE reporter_user_id = ${supporter})`)
    await write(
      sql`/* clearWithdrawnReports */ DELETE FROM content_reports WHERE reporter_user_id = ${supporter}`,
    )
    await clearHistory()
  }
})
