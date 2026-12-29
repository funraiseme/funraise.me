import { expect, test } from 'bun:test'
import { socialFixture } from './social-fixture.mts'

const { call, topic, approveCharity } = socialFixture()
const topicPath = '/discovery?kind=topic'
const postPath = '/discovery?kind=discussion'

test('public discovery indexes only verified charities, brands and public figures', async () => {
  const person = await topic('person', 'Lector público')
  const charity = await topic('charity', 'Lector verificado')
  const brand = await topic('brand', 'Lector prensa')
  const route = `${topicPath}&q=LECTOR`
  expect((await call(route)).items.map((row: { id: string }) => row.id)).toEqual([brand])
  await approveCharity(charity, '56-6789012')
  await call(`/topics/${person}`, 0, { publicFigure: true })
  expect((await call(route)).items).toHaveLength(3)
  expect((await call('/discovery?kind=charity&q=lector')).items).toEqual([
    { id: charity, type: 'charity', title: 'Lector verificado', summary: '', hasImage: false },
  ])
  expect((await call(`${route}&cursor=${charity}`)).items).toHaveLength(1)
  await call(`/topics/${person}`, 0, { publicFigure: false })
  expect((await call(`${topicPath}&id=${person}`, 0)).items).toHaveLength(0)
})

test('search returns a public excerpt without author details and drops moderated posts immediately', async () => {
  const topicId = await topic('brand', 'Test discovery')
  const post = { type: 'discussion', topicId, title: 'Climbing', body: 'Mountain climbing paths' }
  const { id } = await call('/posts', 1, post, 201)
  const hit = { id, type: post.type, title: post.title, summary: post.body, hasImage: false }
  const byId = `/discovery?kind=post&id=${id}`
  expect((await call(byId)).items).toEqual([hit])
  expect((await call(`${postPath}&q=mountain`)).items).toContainEqual(hit)
  expect((await call(`${postPath}&q=climbing`)).items).toEqual([hit])
  expect((await call(`${postPath}&cursor=${id}`)).items).not.toContainEqual(hit)
  expect((await call('/discovery?kind=petition&q=climbing')).items).not.toContainEqual(hit)
  const second = { ...post, title: 'Mountain trails', body: 'More climbing' }
  const latest = await call('/posts', 1, second, 201)
  expect((await call(`${postPath}&q=mountain`)).items).toEqual([
    { ...hit, id: latest.id, title: second.title, summary: second.body },
    hit,
  ])
  const report = await call('/reports', 2, { postId: id, reason: 'Test' }, 201)
  await call(`/reports/${report.id}`, 0, { action: 'hide' })
  expect((await call(byId, 1)).items).toEqual([])
})

test('discovery rejects invalid categories, inputs and cursors', async () => {
  await Promise.all(
    [
      'kind=review',
      'kind=post',
      'kind=topic&q=%00',
      'kind=topic&q=',
      'kind=discussion&id=bad',
      'kind=petition&cursor=bad',
      `kind=petition&q=${'a'.repeat(101)}`,
    ].map(query => call(`/discovery?${query}`, undefined, undefined, 422)),
  )
})
