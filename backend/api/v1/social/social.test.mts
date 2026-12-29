import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import { pledgeCard } from '../../../services/petitions/pledge.mts'

import { socialFixture } from './social-fixture.mts'
const { actors, call, topic, applicationsPath, details, approveCharity, getBase } = socialFixture()
test('charity review requires a decision, protects evidence and supports resubmission after rejection', async () => {
  const target = await topic('charity', 'Parks Foundation')
  const route = `/topics/${target}`
  const submit = `${route}/applications`
  await call(route, 0, { verified: true }, 422)
  await call(submit, undefined, details, 401)
  await call(`/topics/${await topic('brand', 'Outside')}/applications`, 1, details, 409)
  const invalidFields = [
    { ein: 'bad' },
    { ein: '00-0000000' },
    { website: 'javascript:alert(1)' },
    { website: 'https://user:pw@example.test/' },
    { legalName: 'x'.repeat(181) },
    { evidence: ' '.repeat(30) },
    { evidence: 'x'.repeat(2001) },
  ]
  await Promise.all(invalidFields.map(invalid => call(submit, 1, { ...details, ...invalid }, 422)))
  const first = await call(submit, 1, details, 201)
  await call(submit, 2, details, 409)
  const pending = (await call(route)).topic.application
  expect(pending.pending).toBe(true)
  expect(pending.profile).toBeNull()
  expect(pending).not.toHaveProperty('evidence')
  await call(applicationsPath, 2, undefined, 403)
  const queue = await call(applicationsPath, 0)
  expect(queue.applications).toContainEqual(
    expect.objectContaining({ id: first.id, evidence: details.evidence }),
  )
  expect((await call(`${applicationsPath}?cursor=${first.id}`, 0)).applications).toEqual([])
  const decision = `${applicationsPath}/${first.id}`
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
  expect(approved.application.profile).toEqual({
    legalName: details.legalName,
    website: details.website,
    ein: '456789012',
  })
  expect(JSON.stringify(approved)).not.toContain(details.evidence)
  await call(submit, 2, details, 409)
  const other = await topic('charity', 'Another parks foundation')
  const duplicate = await call(`/topics/${other}/applications`, 1, details, 201)
  await call(`${applicationsPath}/${duplicate.id}`, 0, { action: 'approve' }, 409)
  await call(route, 0, { verified: false })
  const withdrawn = (await call(route)).topic
  expect(withdrawn.verified).toBe(false)
  expect(withdrawn.application.profile).toBeNull()
  await call(submit, 2, { ...details, ein: '89-7654321' }, 409)
  const own = await call(submit, 0, details, 201)
  expect((await call(applicationsPath, 0)).applications).toContainEqual(
    expect.objectContaining({ id: own.id, own: true }),
  )
  await call(`${applicationsPath}/${own.id}`, 0, { action: 'approve' }, 409)
  expect((await call(route)).topic.verified).toBe(false)
  await call(`${applicationsPath}/${own.id}`, 0, {
    action: 'reject',
    reason: 'Withdrawn by applicant.',
  })
  await call(`${applicationsPath}/${duplicate.id}`, 0, { action: 'approve' })
})

test('concurrent decisions cannot both apply to the same submission', async () => {
  const id = await topic('charity', 'Reading room')
  const path = `/topics/${id}`
  const { limits } = (await call(path)).topic.application
  const fields = {
    ...details,
    legalName: 'a'.repeat(limits.legalName),
    evidence: 'b'.repeat(limits.evidence),
    ein: '56-7890123',
  }
  const application = await call(`${path}/applications`, 1, fields, 201)
  const review = `${applicationsPath}/${application.id}`
  await call(review, 0, { action: 'reject', reason: 'x'.repeat(limits.reason + 1) }, 422)
  const reason = 'x'.repeat(limits.reason)
  const outcomes = await Promise.all(
    [{ action: 'approve' }, { action: 'reject', reason }].map(body =>
      fetch(getBase() + review, {
        method: 'POST',
        headers: {
          cookie: `funraise-session=${actors[0].session}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    ),
  )
  expect(outcomes.map(response => response.status).toSorted((a, b) => a - b)).toEqual([200, 409])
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
  const input = {
    type: 'petition',
    title: 'Repair',
    body: 'Fix equipment',
    topicId: target,
    charityIds: [charity, other],
  }
  await call('/posts', 1, input, 422)
  await call(`/topics/${charity}`, 1, { verified: true }, 403)
  await approveCharity(charity, '12-3456789')
  await approveCharity(other, '34-5678901')
  await call(`/topics/${other}`, 0, { verified: false })
  await call('/posts', 1, input, 422)
  await approveCharity(other, '34-5678901')
  const options = await call('/topics?type=charity&verified=true')
  expect(options.topics).toContainEqual(expect.objectContaining({ id: charity, verified: true }))
  const post = await call('/posts', 1, input, 201)
  const route = `/posts/${post.id}`
  await call('/posts', 1, { ...input, charityIds: [charity, charity] }, 422)
  await call('/posts', 1, { ...input, charityIds: [] }, 422)
  await call('/posts', 1, { ...input, type: 'invalid' }, 422)
  await call('/posts?type=petition&following=true', undefined, undefined, 401)
  await call('/topics?type=invalid', undefined, undefined, 422)
  await call('/topics?cursor=invalid', undefined, undefined, 422)
  await call('/following/pledges?cursor=invalid', 2, undefined, 422)
  const pageCursor = ['1700000000000000', actors[1].id, post.id, charity].join('|')
  const older = await call(`/following/pledges?cursor=${encodeURIComponent(pageCursor)}`, 2)
  expect(older.pledges).toEqual([])
  expect((await call('/posts?type=petition&following=true', 2)).posts).toEqual([])
  const follow = `/users/${actors[1].id}/follow`
  await call(follow, 2, { following: true })
  expect((await call('/users', 2)).users).toContainEqual(
    expect.objectContaining({ name: 'Author', following: true }),
  )
  const result = await call(`/posts?type=petition&following=true&topicId=${target}`, 2)
  expect(result.posts[0]).toMatchObject({ id: post.id, following: true, pledgedCents: '0' })
  expect(result.posts[0].charities).toHaveLength(2)
  const card = Bun.randomUUIDv7()
  await psql.write(sql`/* createSocialCard */ INSERT INTO saved_cards (owner_user_id, id)
    VALUES (${actors[1].id}, ${card})`)
  await pledgeCard(actors[1].id, card, post.id, other, 1200)
  const detail = await call(route, 1)
  expect(detail.post.charities).toContainEqual(
    expect.objectContaining({ id: other, verified: true, ownCents: '1200' }),
  )
  const publicDetail = await call(route)
  expect(publicDetail.post.charities).toContainEqual(
    expect.objectContaining({ id: other, ownCents: null }),
  )
  await call(`/topics/${other}`, 0, { verified: false })
  const withdrawn = await call(`/posts?type=petition&topicId=${target}`, 1)
  expect(withdrawn.posts[0].charities).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: other,
        verified: false,
        ownCents: '1200',
        pledgedCents: '1200',
      }),
      expect.objectContaining({ id: charity, verified: true, ownCents: null }),
    ]),
  )
  await approveCharity(other, '34-5678901')
  expect((await call(route)).post.charities).toContainEqual(
    expect.objectContaining({ id: other, verified: true, ownCents: null, pledgedCents: '1200' }),
  )
  const activity = await call('/following/pledges', 2)
  expect(activity.pledges).toHaveLength(1)
  expect(activity.pledges[0]).toMatchObject({ petitionId: post.id, charityName: 'Trees' })
  expect(activity.pledges[0]).not.toHaveProperty('usdCents')
  await call(follow, 2, { following: false })
  expect((await call('/following/pledges', 2)).pledges).toEqual([])
})
