import { once } from 'node:events'
import { createServer } from 'node:http'
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { createApp } from '@jongleberry/api-server'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import { sessionValkeyClient } from '../../../data-stores/valkey/clients.mts'
import { revokeSession, startChallenge, verifyChallenge } from '../../../services/accounts/index.mts'
import { attachCard } from '../../../services/payments/cards.mts'
import { approveCompletion } from '../../../services/petitions/completion.mts'
import { createPetition } from '../../../services/petitions/create.mts'
import { lockPetition } from '../../../services/petitions/lock.mts'
import { seedPreview } from '../../../services/preview/fixtures.mts'
import { readPreviewSession } from '../../../services/preview-session/index.mts'
import { previewSessionKey } from '../../../services/preview-session/key.mts'
import { registerAdminRoutes } from '../admin/index.mts'
import { registerPetitionRoutes } from './index.mts'

if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-')) {
  throw new Error('Petition route tests require a temporary database')
}

const petitionId = Bun.randomUUIDv7()
const charityId = Bun.randomUUIDv7()
const otherId = Bun.randomUUIDv7()
const reviewId = Bun.randomUUIDv7()
const proofId = Bun.randomUUIDv7()
const path = '/petitions/' + petitionId
const pledge = { charityId, usdCents: 1234 }
const previousPreview = process.env.FUNRAISE_PREVIEW

async function member(name: string) {
  const challenge = await startChallenge(Bun.randomUUIDv7() + '@example.test', name, 'en')
  const login = await verifyChallenge(challenge.challengeId, challenge.code)
  if (!login) throw new Error('Sign-in failed')
  return { id: login.account.id, session: login.session, cookie: 'funraise-session=' + login.session }
}

type Member = Awaited<ReturnType<typeof member>>
let owner: Member
let admin: Member
let moderator: Member

beforeAll(async () => {
  process.env.FUNRAISE_PREVIEW = '1'
  owner = await member('Owner')
  admin = await member('Admin')
  moderator = await member('Moderator')
  await attachCard(owner.id, 'fake-valid-nonce')
  await using tx = await psql.beginTransaction()
  await tx(sql`/* grantPetitionModerator */ UPDATE users SET role = 'moderator' WHERE id = ${moderator.id}`)
  await tx(sql`/* grantPetitionAdmin */ UPDATE users SET role = 'admin' WHERE id = ${admin.id}`)
  await tx(sql`/* seedChoice */ INSERT INTO topics (id, type, name)
    VALUES (${charityId}, 'charity', 'Food bank'), (${otherId}, 'charity', 'Community center')`)
  await tx(sql`/* verifyChoice */ INSERT INTO verified_charities (charity_id, verified_by_id)
    VALUES (${charityId}, ${admin.id}), (${otherId}, ${admin.id})`)
  await createPetition(tx, { id: petitionId, authorId: admin.id, title: 'Free entry', charityIds: [charityId, otherId] })
  await createPetition(tx, { id: proofId, authorId: owner.id, title: 'Trail map', charityIds: [charityId] })
  await createPetition(tx, { id: reviewId, authorId: owner.id, title: 'New trails', charityIds: [charityId] })
  await tx.commit()
})

afterAll(async () => {
  if (previousPreview === undefined) Reflect.deleteProperty(process.env, 'FUNRAISE_PREVIEW')
  else process.env.FUNRAISE_PREVIEW = previousPreview
  await Promise.all([revokeSession(owner.session), revokeSession(admin.session), revokeSession(moderator.session)])
  await using tx = await psql.beginTransaction()
  await tx(sql`/* clearReviewDispatch */ DELETE FROM collection_outbox WHERE petition_id = ${reviewId}`)
  await tx(sql`/* clearReviews */ DELETE FROM fulfillment_submissions WHERE petition_id IN (${reviewId}, ${proofId})`)
  await tx(sql`/* clearReviewApproval */ DELETE FROM completions WHERE petition_id = ${reviewId}`)
  await tx(sql`/* clearReviewPost */ DELETE FROM posts WHERE id IN (${reviewId}, ${proofId})`)
  await tx(sql`/* clearDecisions */ DELETE FROM completions WHERE petition_id = ${petitionId}`)
  await tx(sql`/* clearRevocations */ DELETE FROM revoked_pledges WHERE petition_id = ${petitionId}`)
  await tx(sql`/* clearPromises */ DELETE FROM card_pledges WHERE petition_id = ${petitionId}`)
  await tx(sql`/* clearPetitionCard */ DELETE FROM saved_cards WHERE owner_id = ${owner.id}`)
  await tx(sql`/* clearPetitionFixture */ DELETE FROM posts WHERE id = ${petitionId}`)
  await tx(sql`/* clearVerification */ DELETE FROM verified_charities WHERE verified_by_id = ${admin.id}`)
  await tx(sql`/* clearChoice */ DELETE FROM topics WHERE id IN (${charityId}, ${otherId})`)
  await tx(sql`/* clearSupporters */ DELETE FROM users WHERE id IN (${owner.id}, ${admin.id}, ${moderator.id})`)
  await tx.commit()
})

async function serve(preview: boolean) {
  const app = createApp()
  registerPetitionRoutes(app, preview)
  registerAdminRoutes(app)
  const server = createServer(app.callback()).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No petition listener')
  const origin = 'http://127.0.0.1:' + address.port + '/api/v1'
  return {
    async request(route: string, status: number, cookie = '', data?: object) {
      const response = await fetch(origin + route, {
        method: data ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json' },
        body: data && JSON.stringify(data),
      })
      expect(response.status, route).toBe(status)
      return response
    },
    [Symbol.asyncDispose]: () => server[Symbol.asyncDispose](),
  }
}

test('preview seeding is idempotent and both petition aliases resolve without changing pledges', async () => {
  await using api = await serve(true)
  await seedPreview()
  const repair = await (await api.request('/petitions/repair', 200)).json()
  expect(repair.petition.charities).toHaveLength(2)
  await seedPreview()
  expect(await (await api.request('/petitions/repair', 200)).json()).toEqual(repair)
  const coast = await (await api.request('/petitions/coast', 200)).json()
  expect(coast.petition.charities).toHaveLength(1)
})

test('a guest preview session cannot revoke a member promise', async () => {
  await using api = await serve(true)
  const sessions = '/preview-sessions'
  const started = await api.request(sessions, 201, '', {})
  const cookie = started.headers.get('set-cookie')?.split(';')[0] ?? ''
  const token = cookie.split('=')[1]
  const guest = await readPreviewSession(token)
  if (!guest) throw new Error('Missing preview supporter')
  try {
    await api.request(sessions, 200, cookie, {})
    await api.request(path + '/revoke', 401, cookie, { charityId })
    await api.request('/petitions/invalid', 404)
    await api.request('/petitions/' + Bun.randomUUIDv7(), 404)
    await api.request(path + '/pledges', 422, cookie, { charityId, usdCents: -5 })
    await api.request(path + '/pledges', 401, '', pledge)
    await api.request(path + '/pledges', 422, admin.cookie, pledge)
  } finally {
    await sessionValkeyClient.unlink([previewSessionKey(token)])
    await psql.write(sql`/* clearGuestCard */ DELETE FROM saved_cards WHERE owner_id = ${guest.ownerId}`)
    await psql.write(sql`/* clearGuestUser */ DELETE FROM users WHERE id = ${guest.ownerId}`)
  }
})

test('revocation archives just the selected promise, permits a new pledge and stops at completion', async () => {
  await using api = await serve(false)
  const revoke = path + '/revoke'
  const add = path + '/pledges'
  const cookie = owner.cookie
  await api.request('/petitions/invalid/revoke', 404, cookie, { charityId })
  await api.request('/petitions/' + Bun.randomUUIDv7() + '/revoke', 404, cookie, { charityId })
  await api.request(revoke, 422, cookie, {})
  const previous = process.env.EMAIL_FROM
  const error = spyOn(console, 'error').mockImplementation(() => {})
  try {
    Reflect.deleteProperty(process.env, 'EMAIL_FROM')
    await api.request(add, 201, cookie, pledge)
    await api.request(add, 201, cookie, { charityId: otherId, usdCents: 800 })
    expect(error).toHaveBeenCalledTimes(2)
  } finally {
    error.mockRestore()
    if (previous !== undefined) process.env.EMAIL_FROM = previous
  }
  await api.request(add, 422, cookie, pledge)
  await api.request(revoke, 409, admin.cookie, { charityId, ownerId: owner.id })
  {
    await using approving = await psql.beginTransaction()
    await lockPetition(approving, petitionId)
    await api.request(revoke, 409, cookie, { charityId })
  }
  expect(await (await api.request(revoke, 200, cookie, { charityId })).json()).toEqual({ ok: true })
  await api.request(revoke, 409, cookie, { charityId })
  const updated = await (await api.request(path, 200, cookie)).json()
  expect(updated.petition.pledgedCents).toBe('800')
  expect(updated.petition.charities).toContainEqual(expect.objectContaining({ charityId, ownCents: null }))
  const history = await psql.read(sql`/* checkRevoked */ SELECT owner_id, charity_id, usd_cents::text AS amount
    FROM revoked_pledges WHERE petition_id = ${petitionId}`)
  expect(history.rows).toEqual([{ owner_id: owner.id, charity_id: charityId, amount: '1234' }])
  await using preview = await serve(true)
  await preview.request(add, 201, cookie, { charityId, usdCents: 500 })
  await approveCompletion(admin.id, petitionId, 'Confirmed')
  await api.request(revoke, 409, cookie, { charityId })
  expect((await (await api.request(path, 200)).json()).petition.pledgedCents).toBe('1300')
})

test('a database outage is reported separately from a closed petition', async () => {
  await using api = await serve(false)
  const begin = spyOn(psql, 'beginTransaction').mockRejectedValueOnce(new Error('Transaction unavailable'))
  try {
    const response = await api.request(path + '/revoke', 500, owner.cookie, { charityId })
    expect(await response.text()).not.toContain('Transaction unavailable')
  } finally {
    begin.mockRestore()
  }
})

test('member evidence is private, accepted separately from approval and reviewed with an explanation', async () => {
  await using api = await serve(true)
  const route = '/petitions/' + proofId + '/fulfillment'
  const queue = '/admin/fulfillment'
  const user = owner.cookie
  const staff = admin.cookie
  const evidence = { kind: 'evidence', body: 'The park has published a trail map.' }
  const challenge = { kind: 'challenge', body: 'One trail is still closed.' }
  const accept = { decision: 'accept', reason: 'Verified against the park map.' }
  await api.request(route, 401)
  await api.request(queue, 403, user)
  await api.request('/petitions/' + Bun.randomUUIDv7() + '/fulfillment', 404, user)
  await api.request(route, 422, user, { kind: 'approve' })
  await api.request(route, 422, user, { kind: 'evidence', body: ' ' })
  await api.request(route, 409, user, challenge)
  const { id } = await (await api.request(route, 201, user, evidence)).json()
  await api.request(route, 409, user, evidence)
  const review = '/admin' + route + '/' + id
  const pending = await (await api.request(queue, 200, staff)).json()
  expect(pending.items).toContainEqual(expect.objectContaining({ ...evidence, id, own: false }))
  expect((await (await api.request(route, 200, staff)).json()).items).toEqual([])
  await api.request(review, 403, user, accept)
  await api.request(review, 422, staff, { decision: 'skip' })
  await api.request(review, 422, staff, { decision: 'accept', reason: ' ' })
  {
    await using locked = await psql.beginTransaction()
    await lockPetition(locked, proofId)
    await api.request(review, 409, staff, accept)
  }
  await api.request(review, 200, staff, accept)
  await api.request(review, 409, staff, accept)
  const history = await (await api.request(route, 200, user)).json()
  expect(history.items).toContainEqual({ ...evidence, id, resolution: 'accept', reason: accept.reason })
  expect(history.approval).toBeNull()
  const self = await (await api.request(route, 201, staff, evidence)).json()
  await api.request('/admin' + route + '/' + self.id, 409, staff, accept)
})

test('challenge filing serializes with collection, preserving approval evidence when the petition reopens', async () => {
  await using api = await serve(true)
  const base = '/petitions/' + reviewId
  const route = base + '/fulfillment'
  const collect = '/admin' + base + '/collection'
  const complete = '/admin' + base + '/completion'
  const staff = admin.cookie
  const user = owner.cookie
  const challenge = { kind: 'challenge', body: 'Trail 3 was not opened.' }
  const accept = { decision: 'accept', reason: 'The trail is still under construction.' }
  await api.request(complete, 200, staff, { evidence: 'Map posted.' })
  {
    await using locked = await psql.beginTransaction()
    await lockPetition(locked, reviewId)
    await api.request(collect, 409, staff, {})
    await api.request(route, 409, user, challenge)
  }
  const first = await (await api.request(route, 201, user, challenge)).json()
  const review = '/admin' + route + '/' + first.id
  await api.request(collect, 409, staff, {})
  const listing = await (await api.request('/admin/petitions', 200, staff)).json()
  expect(listing.petitions).toContainEqual(expect.objectContaining({ id: reviewId, challenged: true }))
  const related = await (await api.request(route, 201, moderator.cookie, challenge)).json()
  await api.request(review, 409, moderator.cookie, accept)
  await api.request(review, 200, staff, accept)
  const sibling = await (await api.request(route, 200, moderator.cookie)).json()
  expect(sibling.items).toContainEqual(expect.objectContaining({ id: related.id, resolution: 'accept' }))
  await api.request(collect, 409, staff, {})
  const state = await (await api.request(route, 200, user)).json()
  expect(state.approval).toBeNull()
  const archived = await psql.read(sql`/* archivedDecision */ SELECT approval_evidence, approved_by_id, resolved_by_id
    FROM fulfillment_submissions WHERE id = ${first.id}`)
  expect(archived.rows).toEqual([{ approval_evidence: 'Map posted.', approved_by_id: admin.id, resolved_by_id: admin.id }])
  await api.request(complete, 200, staff, { evidence: 'The opening ceremony took place.' })
  const next = await (await api.request(route, 201, user, challenge)).json()
  await api.request(collect, 409, staff, {})
  await api.request('/admin' + route + '/' + next.id, 200, staff, { decision: 'dismiss', reason: 'Trail 3 is now open.' })
  await api.request(collect, 403, user, {})
  await api.request(collect, 200, staff, {})
  await api.request(route, 409, user, challenge)
  expect((await (await api.request(route, 200, user)).json()).queued).toBe(true)
})
