import { expect, test } from 'bun:test'
import { limitSocial } from '../../guard.mts'
import { socialFixture } from './social-fixture.mts'

const { call, topic, approveCharity, getBase, actors } = socialFixture()
async function submit(path: string, actor: number, body: object) {
  return fetch(getBase() + path, {
    method: 'POST',
    headers: {
      cookie: `funraise-session=${actors[actor].session}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  })
}

test('concurrent identical petitions point to one active action while different charities, deadlines and terms remain distinct', async () => {
  const topicId = await topic('brand', 'Together')
  const a = await topic('charity', 'Library')
  const b = await topic('charity', 'Water')
  await approveCharity(a, '72-2233445')
  await approveCharity(b, '72-2233446')
  const petition = {
    type: 'petition',
    title: 'Help fund transport',
    body: 'Start a shuttle',
    topicId,
    charityIds: [a, b],
  }
  const results = await Promise.all([
    submit('/posts', 1, petition),
    submit('/posts', 2, { ...petition, title: 'HELP   FUND transport', charityIds: [b, a] }),
  ])
  expect(results.map(r => r.status).toSorted((x, y) => x - y)).toEqual([200, 201])
  const [left, right] = await Promise.all(results.map(r => r.json()))
  expect(left.id).toBe(right.id)
  expect(left.duplicate || right.duplicate).toBe(true)
  await call('/posts', 1, { ...petition, charityIds: [b] }, 201)
  await call('/posts', 1, { ...petition, body: 'Start a train' }, 201)
  await call('/posts', 1, { ...petition, expiresAt: '2099-01-01T00:00:00Z' }, 201)
  const report = await call('/reports', 1, { postId: left.id, reason: 'Spam' }, 201)
  await call(`/reports/${report.id}`, 0, { action: 'hide' })
  await call('/posts', 1, petition, 201)
})

test('concurrent repeated reports remain one open case per reporter and allow a new report after resolution', async () => {
  const topicId = await topic('brand', 'Transit desk')
  const { id } = await call(
    '/posts',
    1,
    { type: 'discussion', title: 'Talk', body: 'Talk', topicId },
    201,
  )
  const data = { postId: id, reason: 'Repeated messages' }
  const responses = await Promise.all([submit('/reports', 1, data), submit('/reports', 1, data)])
  expect(responses.map(r => r.status).toSorted((x, y) => x - y)).toEqual([200, 201])
  const [first, repeated] = await Promise.all(responses.map(r => r.json()))
  expect(first.id).toBe(repeated.id)
  const other = await call('/reports', 2, data, 201)
  expect(other.id).not.toBe(first.id)
  await call(`/reports/${first.id}`, 0, { action: 'dismiss' })
  await call('/reports', 1, data, 201)
})

test('posting, replying and reporting have independent per-account quotas and retry instructions', async () => {
  const topicId = await topic('brand', 'Volunteer')
  const data = { type: 'discussion', title: 'A topic', body: 'Details', topicId }
  const { id } = await call('/posts', 1, data, 201)
  const actor = actors[0].id
  await Promise.all(Array.from({ length: 12 }, () => limitSocial('publish', actor)))
  const blocked = await submit('/posts', 0, data)
  expect(blocked.status).toBe(429)
  expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
  const path = `/posts/${id}/replies`
  await call(path, 0, { body: 'A reply' }, 201)
  await Promise.all(Array.from({ length: 29 }, () => limitSocial('reply', actor)))
  await call(path, 0, { body: 'Another reply' }, 429)
  await call('/reports', 0, { postId: id, reason: 'Spam' }, 201)
  await Promise.all(Array.from({ length: 9 }, () => limitSocial('report', actor)))
  await call('/reports', 0, { postId: id, reason: 'Spam' }, 429)
  await call('/posts', 2, data, 201)
})
