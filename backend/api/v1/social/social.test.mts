import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createApp } from '@jongleberry/api-server'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import { revokeSession, startChallenge, verifyChallenge } from '../../../services/accounts/index.mts'
import { staffPetitions } from '../../../services/admin/index.mts'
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
  await tx(sql`/* cleanSocialApplications */ DELETE FROM charity_applications WHERE charity_id = ANY(${topicIds}::uuid[])`)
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

const applicationsPath = '/admin/charity-applications'
const details = { legalName: 'Parks Inc.', ein: '45-6789012', website: 'https://parks.example.test/', evidence: 'Private reference' }

async function approveCharity(id: string, ein: string) {
  const submission = await call('/topics/' + id + '/applications', 1, { ...details, ein }, 201)
  await call(applicationsPath + '/' + submission.id, 0, { action: 'approve' })
}

test('charity review requires a decision, protects evidence and supports resubmission after rejection', async () => {
  const target = await topic('charity', 'Parks Foundation')
  const route = '/topics/' + target
  const submit = route + '/applications'
  await call(route, 0, { verified: true }, 422)
  await call(submit, undefined, details, 401)
  await call('/topics/' + await topic('brand', 'Outside') + '/applications', 1, details, 409)
  const invalidFields = [{ ein: 'bad' }, { ein: '00-0000000' }, { website: 'javascript:alert(1)' },
    { website: 'https://user:pw@example.test/' }, { legalName: 'x'.repeat(181) }, { evidence: ' '.repeat(30) },
    { evidence: 'x'.repeat(2001) }]
  await Promise.all(invalidFields.map(invalid => call(submit, 1, { ...details, ...invalid }, 422)))
  const first = await call(submit, 1, details, 201)
  await call(submit, 2, details, 409)
  const pending = (await call(route)).topic.application
  expect(pending.pending).toBe(true)
  expect(pending.profile).toBeNull()
  expect(pending).not.toHaveProperty('evidence')
  await call(applicationsPath, 2, undefined, 403)
  const queue = await call(applicationsPath, 0)
  expect(queue.applications).toContainEqual(expect.objectContaining({ id: first.id, evidence: details.evidence }))
  expect((await call(applicationsPath + '?cursor=' + first.id, 0)).applications).toEqual([])
  const decision = applicationsPath + '/' + first.id
  await call(decision, 2, { action: 'approve' }, 403)
  await call(decision, 0, { action: 'ignore' }, 422)
  await call(decision, 0, { action: 'reject', reason: '' }, 422)
  const reason = 'Please include a public registry reference.'
  await call(decision, 0, { action: 'reject', reason })
  await call(decision, 0, { action: 'approve' }, 409)
  expect((await call(route, 1)).topic.application.rejectionReason).toBe(reason)
  expect((await call(route, 2)).topic.application.rejectionReason).toBeNull()
  await approveCharity(target, details.ein)
  const approved = (await call(route)).topic
  expect(approved.verified).toBe(true)
  expect(approved.application.profile).toEqual({ legalName: details.legalName, website: details.website, ein: '456789012' })
  expect(JSON.stringify(approved)).not.toContain(details.evidence)
  await call(submit, 2, details, 409)
  const other = await topic('charity', 'Another parks foundation')
  const duplicate = await call('/topics/' + other + '/applications', 1, details, 201)
  await call(applicationsPath + '/' + duplicate.id, 0, { action: 'approve' }, 409)
  await call(route, 0, { verified: false })
  const withdrawn = (await call(route)).topic
  expect(withdrawn.verified).toBe(false)
  expect(withdrawn.application.profile).toBeNull()
  await call(submit, 2, { ...details, ein: '89-7654321' }, 409)
  const own = await call(submit, 0, details, 201)
  expect((await call(applicationsPath, 0)).applications).toContainEqual(expect.objectContaining({ id: own.id, own: true }))
  await call(applicationsPath + '/' + own.id, 0, { action: 'approve' }, 409)
  expect((await call(route)).topic.verified).toBe(false)
  await call(applicationsPath + '/' + own.id, 0, { action: 'reject', reason: 'Withdrawn by applicant.' })
  await call(applicationsPath + '/' + duplicate.id, 0, { action: 'approve' })
})

test('concurrent decisions cannot both apply to the same submission', async () => {
  const id = await topic('charity', 'Reading room')
  const path = '/topics/' + id
  const { limits } = (await call(path)).topic.application
  const fields = { ...details, legalName: 'a'.repeat(limits.legalName), evidence: 'b'.repeat(limits.evidence), ein: '56-7890123' }
  const application = await call(path + '/applications', 1, fields, 201)
  const review = applicationsPath + '/' + application.id
  await call(review, 0, { action: 'reject', reason: 'x'.repeat(limits.reason + 1) }, 422)
  const reason = 'x'.repeat(limits.reason)
  const outcomes = await Promise.all([{ action: 'approve' }, { action: 'reject', reason }].map(body =>
    fetch(base + review, {
      method: 'POST', headers: { cookie: 'funraise-session=' + actors[0].session, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })))
  expect(outcomes.map(response => response.status).sort((a, b) => a - b)).toEqual([200, 409])
  const final = (await call(path, 1)).topic
  const approved = outcomes[0].ok
  expect(final.verified).toBe(approved)
  expect(final.application.rejectionReason).toBe(approved ? null : reason)
  expect(final.application.pending).toBe(false)
})

test('verified beneficiaries and following feeds stay separate and hide private pledge amounts', async () => {
  const target = await topic('brand', 'Gear')
  const charity = await topic('charity', 'Parks')
  const other = await topic('charity', 'Trees')
  const input = { type: 'petition', title: 'Repair', body: 'Fix equipment', topicId: target, charityIds: [charity, other] }
  await call('/posts', 1, input, 422)
  await call('/topics/' + charity, 1, { verified: true }, 403)
  await approveCharity(charity, '12-3456789')
  await approveCharity(other, '34-5678901')
  await call('/topics/' + other, 0, { verified: false })
  await call('/posts', 1, input, 422)
  await approveCharity(other, '34-5678901')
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
  await approveCharity(charity, '23-4567890')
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

test('notifications are private, deduplicate follows and respect reply moderation', async () => {
  const target = await topic('brand', 'Community library')
  const post = await call('/posts', 0, { type: 'discussion', topicId: target, title: 'Opening hours', body: 'Planning' }, 201)
  const follow = '/users/' + actors[0].id + '/follow'
  await call('/notifications', undefined, undefined, 401)
  await call(follow, 2, { following: true })
  await call(follow, 2, { following: true })
  const replies = '/posts/' + post.id + '/replies'
  await call(replies, 0, { body: 'My own reply' }, 201)
  const reply = await call(replies, 2, { body: 'Please include weekends' }, 201)
  const { items } = await call('/notifications', 0)
  expect(items).toHaveLength(2)
  expect(items[0]).toMatchObject({ postId: post.id, actorName: 'Reader', read: false })
  expect(items[1].postId).toBeNull()
  const read = '/notifications/' + items[0].id + '/read'
  await call(read, 2, {}, 404)
  await call(read, 0, {})
  await call(read, 0, {})
  expect((await call('/notifications', 0)).items[0].read).toBe(true)
  expect((await call('/notifications?cursor=' + items[0].id, 0)).items).toEqual([items[1]])
  await call(follow, 2, { following: false })
  const report = await call('/reports', 1, { reason: 'Duplicate', postId: post.id, replyId: reply.id }, 201)
  await call('/reports/' + report.id, 0, { action: 'hide' })
  expect((await call('/notifications', 0)).items).toEqual([])
})

test('petition deadlines are optional future UTC instants, preserved across feed and details', async () => {
  const topicId = await topic('brand', 'Cinema')
  const charityId = await topic('charity', 'Film archive')
  await approveCharity(charityId, '72-8866886')
  const input = {
    type: 'petition', topicId, title: 'Host a screening', body: 'Show the restored film.', charityIds: [charityId],
  }
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString()
  await call('/posts', 1, { ...input, type: 'discussion', expiresAt }, 422)
  const invalid = [true, '', '2030-02-30T12:00:00Z', '2099-03-01T24:00:00Z', '2099-01-01T00:00:00',
    '2099-01-01T00:00:00-03:00', '2020-01-01T00:00:00Z', '2099-12-01T99:00:00Z']
  await Promise.all(invalid.map(value => call('/posts', 1, { ...input, expiresAt: value }, 422)))
  const open = await call('/posts', 1, { ...input, expiresAt: null }, 201)
  const cutoff = await call('/posts', 1, { ...input, expiresAt }, 201)
  const route = '/posts/' + cutoff.id
  expect((await call(route)).post).toMatchObject({ expiresAt, expired: false })
  const feed = '/posts?type=petition&topicId=' + topicId
  const { posts } = await call(feed)
  expect(posts).toContainEqual(expect.objectContaining({ id: open.id, expiresAt: null, expired: false }))
  expect(posts).toContainEqual(expect.objectContaining({ id: cutoff.id, expiresAt, expired: false }))
  await psql.write(sql`/* simulateDeadline */ UPDATE petition_deadlines
    SET expires_at = '2020-01-01T00:00:00Z' WHERE petition_id = ${cutoff.id}`)
  expect((await call(route)).post).toMatchObject({ expired: true, completed: false })
  expect((await staffPetitions(null)).petitions).toContainEqual(expect.objectContaining({
    id: cutoff.id, expired: true, expiresAt: new Date('2020-01-01T00:00:00Z'),
  }))
  expect((await call(feed)).posts).toContainEqual(expect.objectContaining({ id: cutoff.id, expired: true }))
})
