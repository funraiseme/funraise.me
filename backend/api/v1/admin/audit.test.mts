import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../../data-stores/psql/index.mts'
import { adminFixture } from './admin-fixture.mts'

const { request, actors, petitionId } = adminFixture()

test('only administrators can read a private audit page and a denied decision leaves no event', async () => {
  const { admin, member, reviewer, base } = actors()
  await request('/audit', null, 401)
  await request('/audit', member, 403)
  await request('/audit', reviewer, 403)
  await request('/audit?cursor=bad', admin, 422)
  const evidence = { evidence: 'Private approval evidence' }
  const completion = `/petitions/${petitionId}/completion`
  await request(completion, admin, 200, evidence)
  await request(completion, admin, 409, evidence)
  await request(`/accounts/${member.id}`, admin, 200, { suspended: true })
  await request(`/accounts/${member.id}`, admin, 200, { suspended: false })
  await request('/audit?scope=invalid', admin, 422)
  const access = await request('/audit?scope=access', admin, 200)
  expect(access.items.slice(0, 2)).toMatchObject([{ decision: 'restore' }, { decision: 'suspend' }])
  expect(access.items).not.toContainEqual(
    expect.objectContaining({ decision: 'approve_completion' }),
  )
  const result = await fetch(`${base}/audit`, {
    headers: { cookie: `funraise-session=${admin.session}` },
  })
  expect(result.status).toBe(200)
  expect(result.headers.get('cache-control')).toBe('private, no-store')
  const {
    items,
  }: {
    items: { id: string; occurredAt: string; actor: string; decision: string; subject: string }[]
  } = await result.json()
  const event = { id: expect.any(String), occurredAt: expect.any(String), actor: admin.id }
  expect(items.filter(item => item.actor === admin.id)).toEqual([
    { ...event, decision: 'restore', subject: member.id },
    { ...event, decision: 'suspend', subject: member.id },
    { ...event, decision: 'approve_completion', subject: petitionId },
  ])
})

test('the audit cursor skips previously seen events, including when new decisions arrive', async () => {
  const { admin, member } = actors()
  await write(sql`/* seedDecisionPage */
    INSERT INTO admin_decision_events (decision, operator_key, record_key)
    SELECT 'role_member', ${admin.id}::uuid, ${member.id}::uuid
    FROM generate_series(1, 31)
  `)
  const first = await request('/audit', admin, 200)
  expect(first.items).toHaveLength(30)
  expect(first.nextCursor).toBe(first.items[29].id)
  await request(`/accounts/${member.id}`, admin, 200, { role: 'staff' })
  const next = await request(`/audit?cursor=${first.nextCursor}`, admin, 200)
  expect(next.items[0]).toMatchObject({
    actor: admin.id,
    subject: member.id,
    decision: 'role_member',
  })
  expect(next.items[0].id < first.nextCursor).toBe(true)
})

test('database rejects attempts to rewrite or remove the administrator log', async () => {
  const { admin, member } = actors()
  await request(`/accounts/${member.id}`, admin, 200, { role: 'member' })
  await expect(
    write(sql`/* tryRewritingAudit */
    UPDATE admin_decision_events SET occurred_at = now() WHERE operator_key = ${admin.id}
  `),
  ).rejects.toMatchObject({ code: '55000' })
  await expect(
    write(sql`/* tryErasingAudit */
    DELETE FROM admin_decision_events WHERE operator_key = ${admin.id}
  `),
  ).rejects.toMatchObject({ code: '55000' })
  await expect(
    write(sql`/* rejectWrongAuditSubject */
    INSERT INTO admin_decision_events (decision, operator_key, permission_role)
    VALUES ('role_staff',${admin.id},'staff')
  `),
  ).rejects.toMatchObject({ code: '23514' })
})
