import { expect, test } from 'bun:test'
import { socialFixture } from './social-fixture.mts'

// These actors must start with empty profiles regardless of creator-test order.
const { actors, call, topic } = socialFixture()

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
    creator: {
      months: [],
      charities: [],
      nextCharityCursor: null,
      pledges: 0,
      settledPledges: 0,
      petitions: 0,
      fulfilled: 0,
      supporters: 0,
      pledgedCents: '0',
      settledCents: '0',
    },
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
