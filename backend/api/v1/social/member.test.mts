import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../../data-stores/psql/index.mts'
import { pledgeCard } from '../../../services/petitions/pledge.mts'
import { socialFixture } from './social-fixture.mts'
const { actors, call, topic, approveCharity } = socialFixture()

test('trending searches rank distinct recent participants before recency and seek across scores', async () => {
  const topicId = await topic('brand', 'Weekly ranking')
  const post = { topicId, type: 'discussion', body: 'Starlight' }
  const first = await call('/posts', 1, { ...post, title: 'Starlight petition feedback' }, 201)
  const second = await call('/posts', 1, { ...post, title: 'New routes' }, 201)
  const route = '/discovery?kind=discussion&q=starlight'
  const ranked = `${route}&sort=trending&category=brand`
  await call(`/posts/${first.id}/replies`, 2, { body: 'Route one' }, 201)
  await call(`/posts/${first.id}/replies`, 2, { body: 'Another route' }, 201)
  const ids = async (path: string) =>
    (await call(path)).items.map((item: { id: string }) => item.id)
  expect(await ids(route)).toEqual([second.id, first.id])
  expect(await ids(`${route}&cursor=${second.id}`)).toEqual([first.id])
  expect(await ids(ranked)).toEqual([first.id, second.id])
  expect(await ids(`${ranked}&cursor=1%7C${first.id}`)).toEqual([second.id])
  await call(`/posts/${second.id}/replies`, 0, { body: 'Route two' }, 201)
  expect(await ids(ranked)).toEqual([second.id, first.id])
  expect(await ids(`${ranked}&cursor=1%7C${second.id}`)).toEqual([first.id])
  expect(await ids(`${route}&category=person`)).toEqual([])
  expect(await ids('/discovery?kind=topic&q=weekly&category=brand')).toEqual([topicId])
  await Promise.all(
    [
      `${ranked}&cursor=abc`,
      `${route}&sort=unknown`,
      `${route}&category=unknown`,
      '/discovery?kind=topic&sort=trending',
    ].map(path => call(path, undefined, undefined, 422)),
  )
})

test('creator totals deduplicate supporters and ignore hidden petitions even before the feed cursor', async () => {
  const target = await topic('brand', 'River')
  const a = await topic('charity', 'Trees')
  const b = await topic('charity', 'Park')
  await approveCharity(a, '67-8123456')
  await approveCharity(b, '67-8123457')
  const petition = {
    topicId: target,
    body: 'Restore the shore',
    type: 'petition',
    charityIds: [a, b],
  }
  const first = await call('/posts', 1, { ...petition, title: 'Upstream' }, 201)
  const second = await call('/posts', 1, { ...petition, title: 'Downstream' }, 201)
  await call('/posts', 1, { ...petition, title: 'No pledges yet' }, 201)
  await call('/posts', 2, { ...petition, title: 'Another creator' }, 201)
  const owner = actors[2].id
  const card = Bun.randomUUIDv7()
  await write(
    sql`/* creatorTestCard */ INSERT INTO saved_cards (owner_user_id,id) VALUES (${owner},${card})`,
  )
  await pledgeCard(owner, card, first.id, a, 300)
  await pledgeCard(owner, card, first.id, b, 401)
  await pledgeCard(owner, card, second.id, b, 502)
  await write(sql`/* creatorPriorMonth */
    UPDATE card_pledges SET pledged_at=(date_trunc('month',now() AT TIME ZONE 'UTC') - interval '1 month') AT TIME ZONE 'UTC'
    WHERE petition_id=${first.id} AND charity_id=${a}
  `)
  const path = `/users/${actors[1].id}`
  const result = await call(path)
  expect(result.creator.months).toHaveLength(12)
  const pending = { settledCents: '0', settledPledges: 0 }
  expect(result.creator.months[0]).toMatchObject({ ...pending, pledges: 2, pledgedCents: '903' })
  expect(result.creator.months[1]).toMatchObject({ ...pending, pledges: 1, pledgedCents: '300' })
  const trees = { ...pending, id: a, name: 'Trees', pledges: 1, pledgedCents: '300' }
  const park = { ...pending, id: b, name: 'Park', pledges: 2, pledgedCents: '903' }
  expect(result.creator).toEqual({
    ...pending,
    pledges: 3,
    months: result.creator.months,
    charities: [park, trees],
    nextCharityCursor: null,
    petitions: 3,
    fulfilled: 0,
    supporters: 1,
    pledgedCents: '1203',
  })
  expect(JSON.stringify(result.creator)).not.toContain(owner)
  expect((await call(`${path}?charityCursor=${b}`)).creator).toEqual({
    ...result.creator,
    charities: [trees],
  })
  await call(`${path}?charityCursor=nope`, undefined, undefined, 422)
  expect((await call(`${path}?cursor=${first.id}`)).creator).toEqual(result.creator)
  expect((await call(`${path}?view=discussion`)).creator).toBeUndefined()
  const report = await call(
    '/reports',
    2,
    { postId: first.id, reason: 'Hide earlier petition' },
    201,
  )
  await call(`/reports/${report.id}`, 0, { action: 'hide' })
  const visible = (await call(path)).creator
  expect(visible.months[1]).toMatchObject({ pledges: 0, pledgedCents: '0' })
  expect(visible).toMatchObject({
    supporters: 1,
    pledges: 1,
    charities: [{ ...park, pledges: 1, pledgedCents: '502' }],
    petitions: 2,
    pledgedCents: '502',
  })
})
