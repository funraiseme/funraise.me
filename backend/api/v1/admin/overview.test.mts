import { recordScan } from '../../../services/payments/sweep-health.mts'
import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../../data-stores/psql/index.mts'
import { publishHealth, recordQueueFailure } from '../../../services/admin/queue-health.mts'
import { registerStatement } from '../../../services/payments/statement-sweep.mts'
import { adminFixture } from './admin-fixture.mts'

const { request, actors, petitionId, charityId } = adminFixture()

test('only admins see independently registered statement discrepancies, freshness and queue counts', async () => {
  const { admin, reviewer, member, base } = actors()
  await request('/overview', null, 401)
  await request('/overview', reviewer, 403)
  await request('/overview', member, 403)
  await request('/overview?cursor=bad', admin, 422)
  const statement = [
    { charityId, kind: 'fee', eventReference: 'adjustment:admin-queued', usdCents: 200 },
  ]
  await registerStatement(admin.id, petitionId, new TextEncoder().encode(JSON.stringify(statement)))
  const health = { waiting: 10, active: 4, failed: 2, delayed: 1 }
  await Promise.all([publishHealth(health), recordQueueFailure(), recordScan('statements')])
  const response = await fetch(`${base}/overview`, {
    headers: { cookie: `funraise-session=${admin.session}` },
  })
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const page = await response.json()
  expect(page.statements).toContainEqual({
    petitionId,
    checkedAt: expect.any(String),
    mismatch: true,
    stale: false,
  })
  expect(Object.keys(page.processor).toSorted()).toEqual([
    'backlogMinutes',
    'lastAttemptAt',
    'lastAttemptComplete',
    'lastCheckedAt',
    'nextStartAt',
  ])
  expect(page.sweeps).toHaveLength(4)
  expect(page.sweeps).toContainEqual({
    name: 'statements',
    checkpointSeconds: null,
    scanSeconds: expect.any(Number),
    stalled: false,
  })
  expect(page.health).toEqual({
    ...health,
    lastFailedAt: expect.any(String),
    observedAt: expect.any(String),
  })
  expect(page.counts).toMatchObject({
    uncertain: expect.any(Number),
    submitted: expect.any(Number),
    pendingDispatch: expect.any(Number),
    reports: expect.any(Number),
    grants: expect.any(Number),
    approvedGrants: expect.any(Number),
    transfers: expect.any(Number),
    discrepancies: expect.any(Number),
    notices: expect.any(Number),
    reviews: expect.any(Number),
  })
  expect(JSON.stringify(page)).not.toContain(admin.id)
  expect(JSON.stringify(page)).not.toContain('adjustment:admin-queued')
  await write(
    sql`/* expireOverviewExample */ UPDATE verified_statements SET verified_at=now()-interval '25 hours' WHERE post_id=${petitionId}`,
  )
  const stale = await request('/overview', admin, 200)
  expect(stale.statements).toContainEqual(expect.objectContaining({ petitionId, stale: true }))
  const next = await request(`/overview?cursor=${petitionId}`, admin, 200)
  expect(next.statements).not.toContainEqual(expect.objectContaining({ petitionId }))
})
