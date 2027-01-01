import { expect, test } from 'bun:test'
import { closeAccount } from '../../../services/accounts/closure.mts'
import { suspend } from '../../../services/admin/index.mts'
import { socialFixture } from './social-fixture.mts'

const { actors, call, topic } = socialFixture()

test('retained contributions link only to available profiles and recover on reinstatement', async () => {
  const author = actors[1].id
  const profile = `/users/${author}`
  const topicId = await topic('brand', 'Community gardens')
  const data = { topicId, type: 'discussion', title: 'Garden plans', body: 'Can we grow herbs?' }
  const { id } = await call('/posts', 1, data, 201)
  const path = `/posts/${id}`
  await call(`${path}/replies`, 1, { body: 'Mint and rosemary' }, 201)
  await call(`${path}/replies`, 2, { body: 'And thyme' }, 201)
  await call(`${profile}/follow`, 2, { following: true })

  async function check(authorId: string | null, authorName: string) {
    const detail = await call(path, 2)
    const byline = { authorId, authorName }
    expect(detail.post).toMatchObject({ ...byline, title: data.title })
    expect(detail.replies).toMatchObject([
      { authorId: actors[2].id, body: 'And thyme' },
      { ...byline, body: 'Mint and rosemary' },
    ])
    const feed = await call(`/posts?type=discussion&topicId=${topicId}`)
    expect(feed.posts).toMatchObject([{ ...byline, id }])
    if (!authorId) {
      expect(JSON.stringify(detail)).not.toContain(author)
      await call(profile, 2, undefined, 404)
      await call(`${profile}/follow`, 2, { following: true }, 422)
    }
  }

  await check(author, 'Author')
  expect(await suspend(actors[0].id, author, true)).toBe(true)
  try {
    await check(null, 'Author')
  } finally {
    expect(await suspend(actors[0].id, author, false)).toBe(true)
  }
  await check(author, 'Author')
  expect(await closeAccount(author)).toBe(true)
  await check(null, 'Deleted member')
})
