import { signIn } from '../session-fixture.mts'
import {
  startChallenge,
  verifyChallenge,
  listSessions,
  revokeSession,
} from '../../../services/accounts/index.mts'
import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import { adminFixture } from './admin-fixture.mts'

const { request, petitionId, charityId, actors } = adminFixture()

test('grant summaries and beneficiary filters are restricted to administrators', async () => {
  const { admin, reviewer } = actors()
  await request('/grants', null, 401)
  await request('/grants', reviewer, 403)
  await request('/grants?cursor=bad', admin, 422)
  await request('/payments?state=grants&charity=invalid', admin, 422)
  await request('/payments?state=replaced', admin, 200)
  await request(`/payments?state=settled&charity=${charityId}`, admin, 422)
  const report = await request('/grants', admin, 200)
  expect(Array.isArray(report.items)).toBe(true)
})

test('staff promotion requires a fresh challenge and earlier sessions cannot regain authority', async () => {
  const { admin, member, reviewer } = actors()
  const account = `/accounts/${member.id}`
  await request('/accounts', null, 401)
  await request('/accounts', member, 403)
  await request(account, reviewer, 403, { role: 'staff' })
  await request(account, admin, 422, { role: 'admin' })
  await request(`/accounts/${admin.id}`, admin, 409, { role: 'member' })
  await request(`/accounts/${admin.id}`, admin, 409, { suspended: true })
  const pending = await startChallenge(member.email, 'Member', 'en')
  await request(account, admin, 200, { role: 'staff' })
  await request('/petitions', member, 401)
  expect(await verifyChallenge(pending.challengeId, pending.code)).toBeNull()
  const staff = await signIn('Member', member.email)
  expect((await listSessions(staff.id, staff.session)).sessions).toHaveLength(1)
  await request('/petitions', staff, 200)
  await request('/accounts', staff, 403)
  await request(account, admin, 200, { suspended: true })
  await request('/petitions', staff, 401)
  const { users } = await request('/accounts', admin, 200)
  expect(users).toContainEqual({ id: member.id, name: 'Member', role: 'staff', suspended: true })
  await request(account, admin, 200, { suspended: false })
  await request('/petitions', staff, 200)
  await request(account, admin, 200, { role: 'member' })
  await request('/petitions', staff, 401)
  await request('/petitions', member, 401)
  await revokeSession(staff.session)
  Object.assign(member, await signIn('Member', member.email))
  await request('/petitions', member, 403)
})

test('staff approval requires a current grant, collection requires verified beneficiaries and an admin', async () => {
  const { admin, reviewer } = actors()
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
  const blocked = await request('/petitions', admin, 200)
  expect(blocked.petitions).toContainEqual(
    expect.objectContaining({ id: petitionId, queued: false, unverifiedCharities: ['Education'] }),
  )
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
    unverifiedCharities: [],
    expiresAt: null,
    expired: false,
  })
})

test('only administrators can inspect payment processing and notification status', async () => {
  const { admin, member, reviewer } = actors()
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
  const { admin, member, reviewer } = actors()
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
  await request(decision, reviewer, 403, { action: 'start', reference: 'external-1' })
  await request(decision, admin, 422, { action: 'start', reference: 'invalid reference' })
  await request(decision, admin, 409, { action: 'start', reference: 'external-1' })
  await request(decision, admin, 409, { action: 'cancel' })
})

test('dispute releases require an administrator, an unambiguous request and an active review', async () => {
  const { admin, member, reviewer } = actors()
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
  const { admin, member, reviewer } = actors()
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

test('notice decisions require an administrator and the exact delivery attempt', async () => {
  const { admin, member, reviewer } = actors()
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
