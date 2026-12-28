import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createApp } from '@jongleberry/api-server'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import { revokeSession, startChallenge, verifyChallenge } from '../../../services/accounts/index.mts'
import { pledgeCard } from '../../../services/petitions/pledge.mts'
import { registerMediaRoutes } from '../media/index.mts'
import { registerSocialRoutes } from './index.mts'

if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-')) {
  throw new Error('Social integration tests require a temporary database')
}

const app = createApp()
registerSocialRoutes(app)
registerMediaRoutes(app, true)
const server = createServer(app.callback())
const actors: { id: string; session: string }[] = []
const topicIds: string[] = []
let base = ''

async function join(name: string) {
  const challenge = await startChallenge(`${Bun.randomUUIDv7()}@example.test`, name, 'en')
  const result = await verifyChallenge(challenge.challengeId, challenge.code)
  if (!result) throw new Error('Unable to create test user')
  actors.push({ id: result.account.id, session: result.session })
}

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No listener')
  base = `http://127.0.0.1:${address.port}/api/v1`
  await join('Admin')
  await join('Author')
  await join('Reader')
  await psql.write(sql`/* grantTestRole */ UPDATE users SET role = 'admin' WHERE id = ${actors[0].id}`)
})

afterAll(async () => {
  server.close()
  await Promise.all(actors.map(actor => revokeSession(actor.session)))
  const ids = actors.map(actor => actor.id)
  await using tx = await psql.beginTransaction()
  await tx(sql`/* cleanHiddenReplies */ DELETE FROM hidden_replies WHERE report_id IN
    (SELECT id FROM content_reports WHERE reporter_id = ANY(${ids}::uuid[]))`)
  await tx(sql`/* cleanHiddenPosts */ DELETE FROM hidden_posts WHERE report_id IN
    (SELECT id FROM content_reports WHERE reporter_id = ANY(${ids}::uuid[]))`)
  await tx(sql`/* cleanSocialReports */ DELETE FROM content_reports WHERE reporter_id = ANY(${ids}::uuid[])`)
  await tx(sql`/* cleanSocialPledges */ DELETE FROM card_pledges WHERE owner_id = ANY(${ids}::uuid[])`)
  await tx(sql`/* cleanSocialCards */ DELETE FROM saved_cards WHERE owner_id = ANY(${ids}::uuid[])`)
  await tx(sql`/* cleanSocialPosts */ DELETE FROM posts WHERE author_user_id = ANY(${ids}::uuid[])`)
  await tx(sql`/* cleanSocialVerifications */ DELETE FROM verified_charities WHERE charity_id = ANY(${topicIds}::uuid[])`)
  await tx(sql`/* cleanSocialFigures */ DELETE FROM public_figures WHERE topic_id = ANY(${topicIds}::uuid[])`)
  await tx(sql`/* cleanSocialTopics */ DELETE FROM topics WHERE id = ANY(${topicIds}::uuid[])`)
  await tx(sql`/* cleanSocialUsers */ DELETE FROM users WHERE id = ANY(${ids}::uuid[])`)
  await tx.commit()
})

async function call(path: string, actor?: number, body?: object, expected = 200) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(actor !== undefined && { cookie: 'funraise-session=' + actors[actor].session }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  })
  expect(response.status, path).toBe(expected)
  return expected < 400 ? response.json() : null
}

async function topic(type: string, name: string) {
  const { id } = await call('/topics', 1, { type, name }, 201)
  topicIds.push(id)
  return id
}

test('verified beneficiaries and following feeds stay separate and hide private pledge amounts', async () => {
  const target = await topic('brand', 'Gear')
  const charity = await topic('charity', 'Parks')
  const other = await topic('charity', 'Trees')
  const input = { type: 'petition', title: 'Repair', body: 'Fix equipment', topicId: target, charityIds: [charity, other] }
  await call('/posts', 1, input, 422)
  await call('/topics/' + charity, 1, { verified: true }, 403)
  await call('/topics/' + charity, 0, { verified: true })
  await call('/topics/' + other, 0, { verified: true })
  await call('/topics/' + other, 0, { verified: false })
  await call('/posts', 1, input, 422)
  await call('/topics/' + other, 0, { verified: true })
  const options = await call('/topics?type=charity&verified=true')
  expect(options.topics).toContainEqual(expect.objectContaining({ id: charity, verified: true }))
  const post = await call('/posts', 1, input, 201)
  const route = '/posts/' + post.id
  await call('/posts', 1, { ...input, charityIds: [charity, charity] }, 422)
  await call('/posts', 1, { ...input, charityIds: [] }, 422)
  await call('/posts', 1, { ...input, type: 'invalid' }, 422)
  await call('/posts?type=petition&following=true', undefined, undefined, 401)
  await call('/topics?type=invalid', undefined, undefined, 422)
  await call('/topics?cursor=invalid', undefined, undefined, 422)
  await call('/following/pledges?cursor=invalid', 2, undefined, 422)
  const pageCursor = ['1700000000000000', actors[1].id, post.id, charity].join('|')
  const older = await call('/following/pledges?cursor=' + encodeURIComponent(pageCursor), 2)
  expect(older.pledges).toEqual([])
  expect((await call('/posts?type=petition&following=true', 2)).posts).toEqual([])
  const follow = '/users/' + actors[1].id + '/follow'
  await call(follow, 2, { following: true })
  expect((await call('/users', 2)).users).toContainEqual(expect.objectContaining({ name: 'Author', following: true }))
  const result = await call('/posts?type=petition&following=true&topicId=' + target, 2)
  expect(result.posts[0]).toMatchObject({ id: post.id, following: true, pledgedCents: '0' })
  expect(result.posts[0].charities).toHaveLength(2)
  const card = Bun.randomUUIDv7()
  await psql.write(sql`/* createSocialCard */ INSERT INTO saved_cards (owner_id, card_id)
    VALUES (${actors[1].id}, ${card})`)
  await pledgeCard(actors[1].id, card, post.id, other, 1200)
  const detail = await call(route, 1)
  expect(detail.post.charities).toContainEqual(expect.objectContaining({ id: other, ownCents: '1200' }))
  const publicDetail = await call(route)
  expect(publicDetail.post.charities).toContainEqual(expect.objectContaining({ id: other, ownCents: null }))
  const activity = await call('/following/pledges', 2)
  expect(activity.pledges).toHaveLength(1)
  expect(activity.pledges[0]).toMatchObject({ petitionId: post.id, charityName: 'Trees' })
  expect(activity.pledges[0]).not.toHaveProperty('usdCents')
  await call(follow, 2, { following: false })
  expect((await call('/following/pledges', 2)).pledges).toEqual([])
})

test('a private person cannot be reviewed and status changes affect published reviews', async () => {
  const person = await topic('person', 'Person')
  const review = { type: 'review', topicId: person, title: 'Review', body: 'Example', rating: 4 }
  await call('/posts', 1, review, 422)
  await call('/topics/' + person, 0, { publicFigure: true })
  expect((await call('/topics/' + person)).topic.reviewable).toBe(true)
  await call('/posts', 1, { ...review, rating: 6 }, 422)
  const post = await call('/posts', 1, review, 201)
  try {
    await call('/review-settings', 0, { type: 'person', enabled: false })
    expect((await call('/review-settings')).settings.person).toBe(false)
    await call('/posts/' + post.id, undefined, undefined, 404)
    await call('/posts', 1, review, 422)
  } finally {
    await call('/review-settings', 0, { type: 'person', enabled: true })
  }
  await call('/topics/' + person, 0, { publicFigure: false })
  await call('/posts/' + post.id, undefined, undefined, 404)
})

test('report decisions hide just the selected reply or the whole discussion', async () => {
  const topicId = await topic('brand', 'Maker')
  const { id } = await call('/posts', 1, { type: 'discussion', topicId, title: 'Talk', body: 'Example' }, 201)
  const route = '/posts/' + id
  const reply = await call(route + '/replies', 2, { body: 'Reply' }, 201)
  expect((await call(route)).replies).toHaveLength(1)
  const report = await call('/reports', 1, { postId: id, replyId: reply.id, reason: 'Spam' }, 201)
  await call('/reports', 1, undefined, 403)
  await call('/reports/' + report.id, 2, { action: 'hide' }, 403)
  expect((await call('/reports', 0)).reports).toContainEqual(expect.objectContaining({ id: report.id, body: 'Reply' }))
  await call('/reports/' + report.id, 0, { action: 'hide' })
  expect((await call(route)).replies).toEqual([])
  const second = await call('/reports', 2, { postId: id, reason: 'Spam' }, 201)
  await call('/reports/' + second.id, 0, { action: 'hide' })
  await call(route, 1, undefined, 404)
  await call(route + '/replies', 2, { body: 'Reply' }, 404)
})

test('post covers require ownership, retain only a WebP and stop serving on moderation', async () => {
  const topicId = await topic('brand', 'Image test')
  const { id } = await call('/posts', 1, { type: 'discussion', topicId, title: 'Cover', body: 'Example' }, 201)
  const uri = base + '/posts/' + id + '/image'
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const upload = (actor: number, type: string, bytes: Buffer) => fetch(uri, {
    method: 'POST',
    headers: { 'Content-Type': type, cookie: 'funraise-session=' + actors[actor].session },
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
  expect((await call('/posts/' + id)).post.hasImage).toBe(true)
  const report = await call('/reports', 2, { postId: id, reason: 'Inappropriate image' }, 201)
  await call('/reports/' + report.id, 0, { action: 'hide' })
  expect((await fetch(uri)).status).toBe(404)
  expect((await upload(1, 'image/png', png)).status).toBe(403)
})

test('following pagination keeps tied pledge timestamps distinct and excludes other authors', async () => {
  const target = await topic('brand', 'Repair network')
  const charity = await topic('charity', 'Food rescue')
  await call('/topics/' + charity, 0, { verified: true })
  const owner = actors[2].id
  const card = Bun.randomUUIDv7()
  await psql.write(sql`/* createFeedCard */ INSERT INTO saved_cards (owner_id, card_id)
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
    INSERT INTO card_pledges (owner_id, card_id, petition_id, charity_id, usd_cents)
    SELECT ${owner}, ${card}, post_id, ${charity}, 100 FROM post_details WHERE topic_id = ${target}
  `)
  await tx.commit()
  await call('/users/' + owner + '/follow', 1, { following: true })
  const first = await call('/following/pledges', 1)
  expect(first.pledges).toHaveLength(30)
  const second = await call('/following/pledges?cursor=' + encodeURIComponent(first.nextCursor), 1)
  expect(second.pledges).toHaveLength(1)
  expect(second.nextCursor).toBeNull()
  const all: { petitionId: string }[] = first.pledges.concat(second.pledges)
  expect(new Set(all.map(item => item.petitionId)).size).toBe(31)
  const path = '/posts?type=petition&following=true&topicId=' + target
  const feed = await call(path, 1)
  expect(feed.posts).toHaveLength(30)
  expect((await call(path + '&cursor=' + feed.nextCursor, 1)).posts).toHaveLength(1)
  expect((await call('/posts?type=discussion&following=true&topicId=' + target, 1)).posts).toEqual([])
  await call('/users/' + owner + '/follow', 1, { following: false })
})
