import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import { staffPetitions } from '../../../services/admin/index.mts'

import { dismissReports } from '../../../services/social/moderation.mts'
import { socialFixture } from './social-fixture.mts'
const { actors, call, topic, approveCharity, getBase } = socialFixture()

test('disabling brand reviews leaves charity reviews available', async () => {
  const brand = await topic('brand', 'Publisher')
  const charity = await topic('charity', 'Library')
  const review = { type: 'review', title: 'Service', body: 'Helpful', rating: 5 }
  try {
    await call('/review-settings', 0, { type: 'brand', enabled: false })
    expect((await call(`/topics/${brand}`)).topic.reviewable).toBe(false)
    expect((await call(`/topics/${charity}`)).topic.reviewable).toBe(true)
    await call('/posts', 1, { ...review, topicId: brand }, 422)
    await call('/posts', 1, { ...review, topicId: charity }, 201)
  } finally {
    await call('/review-settings', 0, { type: 'brand', enabled: true })
  }
})

test('a private person cannot be reviewed and status changes affect published reviews', async () => {
  const person = await topic('person', 'Person')
  const review = { type: 'review', topicId: person, title: 'Review', body: 'Example', rating: 4 }
  await call('/posts', 1, review, 422)
  await call(`/topics/${person}`, 0, { publicFigure: true })
  expect((await call(`/topics/${person}`)).topic.reviewable).toBe(true)
  await call('/posts', 1, { ...review, rating: 6 }, 422)
  const post = await call('/posts', 1, review, 201)
  try {
    await call('/review-settings', 0, { type: 'person', enabled: false })
    expect((await call('/review-settings')).settings.person).toBe(false)
    await call(`/posts/${post.id}`, undefined, undefined, 404)
    await call('/posts', 1, review, 422)
  } finally {
    await call('/review-settings', 0, { type: 'person', enabled: true })
  }
  await call(`/topics/${person}`, 0, { publicFigure: false })
  await call(`/posts/${post.id}`, undefined, undefined, 404)
})

test('report decisions hide just the selected reply or the whole discussion', async () => {
  const topicId = await topic('brand', 'Maker')
  const { id } = await call(
    '/posts',
    1,
    { type: 'discussion', topicId, title: 'Talk', body: 'Example' },
    201,
  )
  const route = `/posts/${id}`
  const reply = await call(`${route}/replies`, 2, { body: 'Reply' }, 201)
  expect((await call(route)).replies).toHaveLength(1)
  const report = await call('/reports', 1, { postId: id, replyId: reply.id, reason: 'Spam' }, 201)
  await call('/reports', 1, undefined, 403)
  await call(`/reports/${report.id}`, 2, { action: 'hide' }, 403)
  expect((await call('/reports', 0)).reports).toContainEqual(
    expect.objectContaining({ id: report.id, body: 'Reply' }),
  )
  await call(`/reports/${report.id}`, 0, { action: 'hide' })
  expect((await call(route)).replies).toEqual([])
  const second = await call('/reports', 2, { postId: id, reason: 'Spam' }, 201)
  await call(`/reports/${second.id}`, 0, { action: 'hide' })
  await call(route, 1, undefined, 404)
  await call(`${route}/replies`, 2, { body: 'Reply' }, 404)
})

test('post covers require ownership, retain only a WebP and stop serving on moderation', async () => {
  const topicId = await topic('brand', 'Image test')
  const { id } = await call(
    '/posts',
    1,
    { type: 'discussion', topicId, title: 'Cover', body: 'Example' },
    201,
  )
  const uri = `${getBase()}/posts/${id}/image`
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const upload = (actor: number, type: string, bytes: Buffer) =>
    fetch(uri, {
      method: 'POST',
      headers: { 'Content-Type': type, cookie: `funraise-session=${actors[actor].session}` },
      body: new Uint8Array(bytes),
    })
  expect((await fetch(uri)).status).toBe(404)
  expect((await upload(2, 'image/png', png)).status).toBe(403)
  expect((await upload(1, 'image/svg+xml', png)).status).toBe(415)
  expect((await upload(1, 'image/jpeg', png)).status).toBe(422)
  expect((await upload(1, 'image/png', png.subarray(0, 12))).status).toBe(422)
  expect((await upload(1, 'image/png', png)).status).toBe(201)
  const response = await fetch(uri)
  expect(response.headers.get('content-type')).toBe('image/webp')
  const bytes = Buffer.from(await response.arrayBuffer())
  expect(bytes.toString('ascii', 8, 12)).toBe('WEBP')
  expect((await upload(0, 'image/webp', bytes)).status).toBe(201)
  expect((await call(`/posts/${id}`)).post.hasImage).toBe(true)
  const report = await call('/reports', 2, { postId: id, reason: 'Inappropriate image' }, 201)
  await call(`/reports/${report.id}`, 0, { action: 'hide' })
  expect((await fetch(uri)).status).toBe(404)
  expect((await upload(1, 'image/png', png)).status).toBe(403)
})

test('following pagination keeps tied pledge timestamps distinct and excludes other authors', async () => {
  const target = await topic('brand', 'Repair network')
  const charity = await topic('charity', 'Food rescue')
  await approveCharity(charity, '23-4567890')
  const owner = actors[2].id
  const card = Bun.randomUUIDv7()
  await psql.write(sql`/* createFeedCard */ INSERT INTO saved_cards (owner_user_id, id)
    VALUES (${owner}, ${card})`)
  await using tx = await psql.beginTransaction()
  await tx(sql`/* seedFeedPosts */
    WITH publish AS (
      INSERT INTO posts (type, author_user_id, title, first_charity_id)
      SELECT 'petition', ${owner}, 'Action ' || n, ${charity} FROM generate_series(1, 31) n
      RETURNING id
    ), details AS (
      INSERT INTO post_details (post_id, topic_id, body) SELECT id, ${target}, 'Details' FROM publish
    )
    INSERT INTO petition_charities (petition_id, charity_id) SELECT id, ${charity} FROM publish
  `)
  await tx(sql`/* seedSimultaneousPledges */
    INSERT INTO card_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units)
    SELECT ${owner}, ${card}, post_id, ${charity}, 100 FROM post_details WHERE topic_id = ${target}
  `)
  await tx.commit()
  await call(`/users/${owner}/follow`, 1, { following: true })
  const first = await call('/following/pledges', 1)
  expect(first.pledges).toHaveLength(30)
  const second = await call(`/following/pledges?cursor=${encodeURIComponent(first.nextCursor)}`, 1)
  expect(second.pledges).toHaveLength(1)
  expect(second.nextCursor).toBeNull()
  const all: { petitionId: string }[] = first.pledges.concat(second.pledges)
  expect(new Set(all.map(item => item.petitionId)).size).toBe(31)
  const path = `/posts?type=petition&following=true&topicId=${target}`
  const feed = await call(path, 1)
  expect(feed.posts).toHaveLength(30)
  expect((await call(`${path}&cursor=${feed.nextCursor}`, 1)).posts).toHaveLength(1)
  expect((await call(`/posts?type=discussion&following=true&topicId=${target}`, 1)).posts).toEqual(
    [],
  )
  await call(`/users/${owner}/follow`, 1, { following: false })
})

test('notifications are private, deduplicate follows and respect reply moderation', async () => {
  const target = await topic('brand', 'Community library')
  const post = await call(
    '/posts',
    0,
    { type: 'discussion', topicId: target, title: 'Opening hours', body: 'Planning' },
    201,
  )
  const follow = `/users/${actors[0].id}/follow`
  await call('/notifications', undefined, undefined, 401)
  await call(follow, 2, { following: true })
  await call(follow, 2, { following: true })
  const replies = `/posts/${post.id}/replies`
  await call(replies, 0, { body: 'My own reply' }, 201)
  const reply = await call(replies, 2, { body: 'Please include weekends' }, 201)
  const { items } = await call('/notifications', 0)
  expect(items).toHaveLength(2)
  expect(items[0]).toMatchObject({ postId: post.id, actorName: 'Reader', read: false })
  expect(items[1].postId).toBeNull()
  const read = `/notifications/${items[0].id}/read`
  await call(read, 2, {}, 404)
  await call(read, 0, {})
  await call(read, 0, {})
  expect((await call('/notifications', 0)).items[0].read).toBe(true)
  expect((await call(`/notifications?cursor=${items[0].id}`, 0)).items).toEqual([items[1]])
  await call(follow, 2, { following: false })
  const report = await call(
    '/reports',
    1,
    { reason: 'Duplicate', postId: post.id, replyId: reply.id },
    201,
  )
  await call(`/reports/${report.id}`, 0, { action: 'hide' })
  expect((await call('/notifications', 0)).items).toEqual([])
})

test('petition deadlines are optional future UTC instants, preserved across feed and details', async () => {
  const topicId = await topic('brand', 'Cinema')
  const charityId = await topic('charity', 'Film archive')
  await approveCharity(charityId, '72-8866886')
  const input = {
    type: 'petition',
    topicId,
    title: 'Host a screening',
    body: 'Show the restored film.',
    charityIds: [charityId],
  }
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString()
  await call('/posts', 1, { ...input, type: 'discussion', expiresAt }, 422)
  const invalid = [
    true,
    '',
    '2030-02-30T12:00:00Z',
    '2099-03-01T24:00:00Z',
    '2099-01-01T00:00:00',
    '2099-01-01T00:00:00-03:00',
    '2020-01-01T00:00:00Z',
    '2099-12-01T99:00:00Z',
  ]
  await Promise.all(invalid.map(value => call('/posts', 1, { ...input, expiresAt: value }, 422)))
  const open = await call('/posts', 1, { ...input, expiresAt: null }, 201)
  const cutoff = await call('/posts', 1, { ...input, expiresAt }, 201)
  const route = `/posts/${cutoff.id}`
  expect((await call(route)).post).toMatchObject({ expiresAt, expired: false })
  const feed = `/posts?type=petition&topicId=${topicId}`
  const { posts } = await call(feed)
  expect(posts).toContainEqual(
    expect.objectContaining({ id: open.id, expiresAt: null, expired: false }),
  )
  expect(posts).toContainEqual(
    expect.objectContaining({ id: cutoff.id, expiresAt, expired: false }),
  )
  await psql.write(sql`/* simulateDeadline */ UPDATE petition_deadlines
    SET expires_at = '2020-01-01T00:00:00Z' WHERE petition_id = ${cutoff.id}`)
  expect((await call(route)).post).toMatchObject({ expired: true, completed: false })
  expect((await staffPetitions(null)).petitions).toContainEqual(
    expect.objectContaining({
      id: cutoff.id,
      expired: true,
      expiresAt: new Date('2020-01-01T00:00:00Z'),
    }),
  )
  expect((await call(feed)).posts).toContainEqual(
    expect.objectContaining({ id: cutoff.id, expired: true }),
  )
})

test('staff can investigate a post and dismiss selected cases atomically with history', async () => {
  const topicId = await topic('brand', 'Investigation')
  const { id } = await call(
    '/posts',
    1,
    { type: 'discussion', topicId, title: 'Review cases', body: 'Example' },
    201,
  )
  const first = await call('/reports', 1, { postId: id, reason: 'A' }, 201)
  const second = await call('/reports', 2, { postId: id, reason: 'B' }, 201)
  const route = '/reports/bulk/dismiss'
  const ids = [second.id, first.id]
  await call(route, 1, { ids }, 403)
  await call(route, 0, { ids: [] }, 422)
  await call(route, 0, { ids: [first.id, first.id] }, 422)
  await call(route, 0, { ids: [first.id, Bun.randomUUIDv7()] }, 409)
  expect((await call(`/reports?postId=${id}`, 0)).reports).toHaveLength(2)
  expect(await call(route, 0, { ids })).toEqual({ dismissed: 2 })
  await call(route, 0, { ids }, 409)
  const past = await call(`/reports?history=true&postId=${id}`, 0)
  expect(past.reports).toHaveLength(2)
  expect(past.reports[0]).toMatchObject({ resolution: 'dismiss', reviewer: expect.any(String) })
  expect((await call(`/reports?postId=${id}`, 0)).reports).toHaveLength(0)
  const third = await call('/reports', 1, { postId: id, reason: 'C' }, 201)
  const fourth = await call('/reports', 2, { postId: id, reason: 'D' }, 201)
  const results = await Promise.all([
    dismissReports(actors[0].id, [third.id, fourth.id]),
    dismissReports(actors[0].id, [fourth.id, third.id]),
  ])
  expect(results.filter(Boolean)).toHaveLength(1)
  expect((await call(`/reports?history=true&postId=${id}`, 0)).reports).toHaveLength(4)
})
