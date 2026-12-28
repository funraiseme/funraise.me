import { once } from 'node:events'
import { createServer } from 'node:http'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createApp } from '@jongleberry/api-server'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import {
  revokeSession,
  startChallenge,
  verifyChallenge,
} from '../../../services/accounts/index.mts'
import { createPetition } from '../../../services/petitions/create.mts'
import { registerAdminRoutes } from './index.mts'

if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-')) {
  throw new Error('Admin integration tests require a temporary database')
}

const app = createApp()
registerAdminRoutes(app)
const server = createServer(app.callback())
const charityId = Bun.randomUUIDv7()
const petitionId = Bun.randomUUIDv7()
let base: string

async function verifiedUser(name: string) {
  const login = await startChallenge(`${Bun.randomUUIDv7()}@example.test`, name, 'en')
  const result = await verifyChallenge(login.challengeId, login.code)
  if (!result) throw new Error('Test account unavailable')
  return { id: result.account.id, session: result.session }
}

type Actor = Awaited<ReturnType<typeof verifiedUser>>
let admin: Actor
let member: Actor
let reviewer: Actor

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing admin listener')
  base = `http://127.0.0.1:${address.port}/api/v1/admin`
  const accounts = await Promise.all([
    verifiedUser('Admin'),
    verifiedUser('Member'),
    verifiedUser('Reviewer'),
  ])
  ;[admin, member, reviewer] = accounts
  await using tx = await psql.beginTransaction()
  await tx(sql`/* grantAdministrator */ UPDATE users SET role = 'admin' WHERE id = ${admin.id}`)
  await tx(sql`/* grantModerator */ UPDATE users SET role = 'moderator' WHERE id = ${reviewer.id}`)
  await tx(sql`/* seedAdminCharity */ INSERT INTO topics (id, type, name)
    VALUES (${charityId}, 'charity', 'Education')`)
  await createPetition(tx, {
    id: petitionId,
    authorId: member.id,
    title: 'Build a school',
    charityIds: [charityId],
  })
  await tx.commit()
})

afterAll(async () => {
  server.close()
  await Promise.all([admin, member, reviewer].map(user => revokeSession(user.session)))
  await using tx = await psql.beginTransaction()
  await tx(
    sql`/* cleanAdminOutbox */ DELETE FROM collection_requests WHERE petition_id = ${petitionId}`,
  )
  await tx(
    sql`/* cleanAdminCompletion */ DELETE FROM petition_completions WHERE petition_id = ${petitionId}`,
  )
  await tx(sql`/* cleanAdminPost */ DELETE FROM posts WHERE id = ${petitionId}`)
  await tx(
    sql`/* cleanAdminVerification */ DELETE FROM verified_charities WHERE charity_id = ${charityId}`,
  )
  await tx(sql`/* cleanAdminCharity */ DELETE FROM topics WHERE id = ${charityId}`)
  await tx(sql`/* cleanAdminPermissions */ UPDATE completion_permissions
    SET is_enabled = FALSE, updated_by_id = NULL WHERE updated_by_id = ${admin.id}`)
  await tx(
    sql`/* cleanAdminSuspensions */ DELETE FROM user_suspensions WHERE administrator_user_id = ${admin.id}`,
  )
  await tx(
    sql`/* cleanAdminAccounts */ DELETE FROM users WHERE id IN (${admin.id}, ${member.id}, ${reviewer.id})`,
  )
  await tx.commit()
})

async function request(path: string, actor: Actor | null, expected: number, data?: object) {
  const result = await fetch(base + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      ...(actor && { cookie: `funraise-session=${actor.session}` }),
      ...(data && { 'content-type': 'application/json' }),
    },
    body: data && JSON.stringify(data),
  })
  expect(result.status, path).toBe(expected)
  return result.ok ? result.json() : null
}

test('admin role and suspension changes take effect on the next request using the current session', async () => {
  const account = `/accounts/${member.id}`
  await request('/accounts', null, 401)
  await request('/accounts', member, 403)
  await request(account, reviewer, 403, { role: 'staff' })
  await request(account, admin, 422, { role: 'admin' })
  await request(`/accounts/${admin.id}`, admin, 409, { role: 'member' })
  await request(`/accounts/${admin.id}`, admin, 409, { suspended: true })
  await request(account, admin, 200, { role: 'staff' })
  await request('/petitions', member, 200)
  await request('/accounts', member, 403)
  await request(account, admin, 200, { suspended: true })
  await request('/petitions', member, 401)
  const { users } = await request('/accounts', admin, 200)
  expect(users).toContainEqual({ id: member.id, name: 'Member', role: 'staff', suspended: true })
  await request(account, admin, 200, { suspended: false })
  await request('/petitions', member, 200)
  await request(account, admin, 200, { role: 'member' })
  await request('/petitions', member, 403)
})

test('staff approval requires a current grant, collection requires verified beneficiaries and an admin', async () => {
  const post = `/petitions/${petitionId}`
  const completion = `${post}/completion`
  const collection = `${post}/collection`
  const evidence = { evidence: 'School opened' }
  await request('/permissions', reviewer, 403, { role: 'moderator', enabled: true })
  await request('/permissions', admin, 422, { role: 'member', enabled: true })
  await request('/permissions', admin, 200, { role: 'moderator', enabled: false })
  await request(completion, reviewer, 403, evidence)
  await request(collection, admin, 409, {})
  await request('/permissions', admin, 200, { role: 'moderator', enabled: true })
  const settings = await request('/permissions', reviewer, 200)
  expect(settings.permissions.moderator).toBe(true)
  await request(completion, reviewer, 422, { evidence: '  ' })
  await request(completion, reviewer, 200, evidence)
  await request(completion, admin, 409, evidence)
  await request(collection, reviewer, 403, {})
  await request(collection, admin, 409, {})
  await psql.write(sql`/* verifyAdminCharity */ INSERT INTO verified_charities (charity_id, verified_by_id)
    VALUES (${charityId}, ${admin.id})`)
  await request(collection, admin, 200, {})
  await request(collection, admin, 409, {})
  const { petitions } = await request('/petitions', admin, 200)
  expect(petitions).toContainEqual({
    id: petitionId,
    title: 'Build a school',
    ...evidence,
    queued: true,
    challenged: false,
    expiresAt: null,
    expired: false,
  })
})

test('only administrators can inspect payment processing and notification status', async () => {
  await request('/payments', null, 401)
  await request('/payments', member, 403)
  await request('/payments', reviewer, 403)
  await request('/payments?state=unexpected', admin, 422)
  await request('/payments?cursor=broken', admin, 422)
  const result = await request('/payments?state=uncertain', admin, 200)
  expect(result.items.length).toBeLessThanOrEqual(30)
  for (const row of result.items) {
    expect(row.state).toBe('uncertain')
    expect(row).not.toHaveProperty('vault_token')
    expect(row).not.toHaveProperty('owner_user_id')
  }
})

test('grant writes require administrator access, exact amounts and a settled charge', async () => {
  const path = `/payments/${petitionId}/grants`
  const proposal = { usdCents: 400, verificationReference: 'check-123' }
  await request(path, null, 401, proposal)
  await request(path, member, 403, proposal)
  await request(path, reviewer, 403, proposal)
  await request(path, admin, 422, { ...proposal, usdCents: 1.5 })
  await request(path, admin, 422, { ...proposal, verificationReference: 'invalid reference' })
  await request(path, admin, 409, proposal)
  const decision = `${path}/${charityId}`
  await request(decision, reviewer, 403, { action: 'approve' })
  await request(decision, admin, 422, { action: 'pay' })
  await request(decision, admin, 409, { action: 'cancel' })
})

test('dispute releases require an administrator, an unambiguous request and an active review', async () => {
  const path = `/payments/${petitionId}/disputes`
  const reviewId = Bun.randomUUIDv7()
  const proposal = { reviewId, verificationReference: 'case-123' }
  const decision = { reviewId, requestId: Bun.randomUUIDv7(), action: 'approve' }
  await request(path, null, 401, proposal)
  await request(path, member, 403, proposal)
  await request(path, reviewer, 403, decision)
  await request(path, admin, 422, { ...proposal, reviewId: 'invalid' })
  await request(path, admin, 422, { ...proposal, verificationReference: 'private notes' })
  await request(path, admin, 422, { ...decision, ...proposal })
  await request(path, admin, 422, { ...decision, requestId: 'invalid' })
  await request(path, admin, 422, { ...decision, action: 'pay' })
  await request(path, admin, 409, proposal)
  await request(path, admin, 409, decision)
})

test('refund releases reject non-admins, mixed decisions, supplied amounts and missing holds', async () => {
  const path = `/payments/${petitionId}/refunds`
  const proposal = { verificationReference: 'refund-123' }
  const decision = { requestId: Bun.randomUUIDv7(), action: 'approve' }
  await request(path, null, 401, proposal)
  await request(path, member, 403, decision)
  await request(path, reviewer, 403, proposal)
  await request('/payments/invalid/refunds', admin, 422, proposal)
  await request(path, admin, 422, { verificationReference: 'private notes' })
  await request(path, admin, 422, { ...proposal, refundCents: 100 })
  await request(path, admin, 422, { ...proposal, ...decision })
  await request(path, admin, 422, { ...decision, requestId: 'invalid' })
  await request(path, admin, 422, { ...decision, action: 'refund' })
  await request(path, admin, 422, { ...decision, reviewId: petitionId })
  await request(path, admin, 409, proposal)
  await request(path, admin, 409, decision)
  await request(path, admin, 409, { ...decision, action: 'cancel' })
})

test('statement comparison accepts only bounded, normalized administrator statements', async () => {
  const path = '/payments/statement'
  const empty = { petitionId, entries: [] }
  const row = { charityId, kind: 'fee', usdCents: 10, eventReference: 'adjustment:fee-1' }
  await request(path, null, 401, empty)
  await request(path, member, 403, empty)
  await request(path, reviewer, 403, empty)
  await request(path, admin, 422, { ...empty, petitionId: 'bad' })
  await request(path, admin, 422, { ...empty, notes: 'extra' })
  await request(path, admin, 404, { ...empty, petitionId: charityId })
  await request(path, admin, 422, { petitionId, entries: {} })
  await request(path, admin, 422, { petitionId, entries: [row, row] })
  const invalidRows = [
    null,
    { ...row, donor: 'extra' },
    { ...row, charityId: 'bad' },
    { ...row, kind: 'wrong' },
    { ...row, usdCents: 0 },
    { ...row, usdCents: 0.1 },
    { ...row, usdCents: Number.MAX_SAFE_INTEGER + 1 },
    { ...row, eventReference: 'fee-1' },
    { ...row, eventReference: `adjustment:${'a'.repeat(129)}` },
  ]
  await Promise.all(
    invalidRows.map(invalid => request(path, admin, 422, { petitionId, entries: [invalid] })),
  )
  const entries = Array.from({ length: 250 }, (_, i) => ({
    ...row,
    eventReference: `adjustment:${i}`,
  }))
  const report = await request(path, admin, 200, { petitionId, entries })
  expect(report.matched).toBe(0)
  expect(report.discrepancies).toHaveLength(250)
  await request(path, admin, 422, { petitionId, entries: [...entries, row] })
  expect(await request(path, admin, 200, empty)).toEqual({ matched: 0, discrepancies: [] })
})

test('notice decisions require an administrator and the exact delivery attempt', async () => {
  const path = `/payments/${petitionId}/notice`
  const decision = {
    attempt: 1,
    claimedAt: '2026-12-28T00:00:00.000Z',
    decision: 'accepted',
    verificationReference: 'case-7',
  }
  await request(path, null, 401, decision)
  await request(path, member, 403, decision)
  await request(path, reviewer, 403, decision)
  await request(path, admin, 422, { ...decision, decision: 'resend' })
  await request(path, admin, 422, { ...decision, attempt: 0 })
  await request(path, admin, 422, { ...decision, claimedAt: 'yesterday' })
  await request(path, admin, 422, { ...decision, address: 'unexpected' })
  await request(path, admin, 409, decision)
})
