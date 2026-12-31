import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../../data-stores/psql/index.mts'
import { pledgeCard } from '../../../services/petitions/pledge.mts'
import { socialFixture } from './social-fixture.mts'
const { actors, call, topic, approveCharity } = socialFixture()

test('public profiles separate authored posts and replies and hide moderated content', async () => {
  const topicId = await topic('brand', 'Public profile')
  const title = 'Bicycle network'
  const { id } = await call(
    '/posts',
    1,
    { topicId, title, type: 'discussion', body: 'Which routes?' },
    201,
  )
  const reply = await call(`/posts/${id}/replies`, 2, { body: 'Riverside' }, 201)
  const author = `/users/${actors[1].id}`
  const reader = `/users/${actors[2].id}`
  expect(await call(author)).toEqual({
    profile: { id: actors[1].id, name: 'Author', following: false },
    creator: { petitions: 0, fulfilled: 0, supporters: 0, pledgedCents: '0', settledCents: '0' },
    items: [],
    nextCursor: null,
  })
  await call(`${author}/follow`, 2, { following: true })
  expect((await call(author, 2)).profile.following).toBe(true)
  const discussions = `${author}?view=discussion`
  expect((await call(discussions)).items).toEqual([
    { id, title, type: 'discussion', summary: 'Which routes?', hasImage: false },
  ])
  expect((await call(`${reader}?view=discussion`)).items).toEqual([])
  const replies = `${reader}?view=replies`
  expect((await call(replies)).items).toEqual([
    { postId: id, id: reply.id, title, summary: 'Riverside' },
  ])
  const report = await call(
    '/reports',
    1,
    { postId: id, reason: 'Hide this reply', replyId: reply.id },
    201,
  )
  await call(`/reports/${report.id}`, 0, { action: 'hide' })
  expect((await call(replies)).items).toEqual([])
  const postReport = await call('/reports', 2, { postId: id, reason: 'Hide this post' }, 201)
  await call(`/reports/${postReport.id}`, 0, { action: 'hide' })
  expect((await call(discussions)).items).toEqual([])
  await call(`${author}?view=pledges`, undefined, undefined, 422)
  await call(`/users/${Bun.randomUUIDv7()}`, undefined, undefined, 404)
})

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
  const path = `/users/${actors[1].id}`
  const result = await call(path)
  expect(result.creator).toEqual({
    petitions: 3,
    fulfilled: 0,
    supporters: 1,
    pledgedCents: '1203',
    settledCents: '0',
  })
  expect((await call(`${path}?cursor=${first.id}`)).creator).toEqual(result.creator)
  expect((await call(`${path}?view=discussion`)).creator).toBeUndefined()
  const report = await call(
    '/reports',
    2,
    { postId: first.id, reason: 'Hide earlier petition' },
    201,
  )
  await call(`/reports/${report.id}`, 0, { action: 'hide' })
  expect((await call(path)).creator).toEqual({
    ...result.creator,
    petitions: 2,
    pledgedCents: '502',
  })
})
