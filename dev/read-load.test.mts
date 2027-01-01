import { ledgerIndex } from '../backend/services/petitions/accounting.mts'
import { charityAccounting } from '../backend/services/petitions/charity-accounting.mts'
import { approveCompletion, requestCollection } from '../backend/services/petitions/completion.mts'
import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../backend/data-stores/psql/index.mts'
import { collectionFixture } from '../backend/services/payments/collection-fixture.mts'
import { paymentAccounting } from '../backend/services/payments/accounting.mts'
import { monthlyAccounting } from '../backend/services/payments/monthly.mts'
import { attachCard } from '../backend/services/payments/cards.mts'
import { pledgeCard } from '../backend/services/petitions/pledge.mts'
import { listPosts } from '../backend/services/social/feed.mts'
import { discoverPosts } from '../backend/services/social/discovery.mts'

const { admin, owner, petition, charity } = collectionFixture()
const size = 5000

async function seedDiscussions() {
  const result = await write(sql`/* seedReadBenchmark */
 WITH profile AS (
   INSERT INTO user_profiles (user_id,name) VALUES (${owner},'Read test')
 ), discussions AS (
   INSERT INTO posts(type,author_user_id,title)
   SELECT 'discussion',${owner},'Benchmark discussion ' || n FROM generate_series(1, ${size}::int) n
   RETURNING id
 )
 INSERT INTO post_details(post_id,topic_id,body)
 SELECT id,${charity},'Benchmark discussion body' FROM discussions`)
  expect(result.rowCount).toBe(size)
}

test('feed and full-text search paginate 5000 overlapping title and body matches', async () => {
  await seedDiscussions()
  try {
    const first = await listPosts(null, { type: 'discussion', topicId: charity })
    expect(first.posts).toHaveLength(30)
    const cursor = first.nextCursor
    if (!cursor) throw new Error('Expected another page')
    const [second, search] = await Promise.all([
      listPosts(null, { type: 'discussion', topicId: charity, cursor }),
      discoverPosts('discussion', { q: 'benchmark', cursor }),
    ])
    expect(search.items.map(row => row.id)).toEqual(second.posts.map(row => row.id))
    expect(new Set([...first.posts, ...second.posts].map(row => row.id)).size).toBe(60)
    expect(second.nextCursor).toBe(search.nextCursor)
  } finally {
    const removed = await write(sql`/* cleanReadBenchmark */
    DELETE FROM posts WHERE author_user_id=${owner} AND type='discussion'
  `)
    expect(removed.rowCount).toBe(size)
  }
})

async function openCollection() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 10000)
  await approveCompletion(admin, petition, 'Benchmark')
  return requestCollection(admin, petition)
}

async function seedEntries() {
  await openCollection()
  const seeded = await write(sql`/* seedAccountingBenchmark */
 WITH charge AS (
  INSERT INTO payment_charges(owner_user_id,petition_id,charity_id,state,provider_reference)
  VALUES (${owner},${petition},${charity},'settled','preview-benchmark') RETURNING id
 )
 INSERT INTO payment_entries(charge_id,kind,usd_minor_units,event_reference,recorded_at)
 SELECT charge.id, CASE WHEN n=0 THEN 'settlement' ELSE 'fee' END::ledger_kinds,
  CASE WHEN n=0 THEN 10000 ELSE 1 END, 'benchmark-'||n, '1999-12-01 00:00Z'
 FROM charge CROSS JOIN generate_series(0,${size}::int) n`)
  expect(seeded.rowCount).toBe(size + 1)
}
test('5001 movements give identical monthly and petition balances under concurrent reads', async () => {
  const before = (await ledgerIndex()).accounting
  await seedEntries()
  const after = (await ledgerIndex()).accounting
  expect(BigInt(after.balanceCents) - BigInt(before.balanceCents)).toBe(5000n)
  expect(BigInt(after.feesCents) - BigInt(before.feesCents)).toBe(5000n)
  // The next page starts within the same charge, not at the next charge.
  const allocation = await charityAccounting(charity, undefined, false)
  expect(allocation?.petitions.find(row => row.id === petition)).toMatchObject({
    settledCents: '10000',
    feesCents: '5000',
    balanceCents: '5000',
  })
  const reads = await Promise.all(
    Array.from({ length: 8 }, async () => {
      const [total, month] = await Promise.all([
        paymentAccounting(petition),
        monthlyAccounting('1999-12'),
      ])
      return [
        total?.charities.find(item => item.charityId === charity)?.balanceCents,
        month?.totals.netChangeCents,
      ]
    }),
  )
  for (const row of reads) expect(row).toEqual(['5000', '5000'])
})
