import { expect, test } from 'bun:test'
import { limitStatement } from '../../guard.mts'
import { adminFixture } from './admin-fixture.mts'

const { request, petitionId, charityId, actors } = adminFixture()
const path = '/payments/statement'
const row = { charityId, kind: 'fee', usdCents: 10, eventReference: 'adjustment:fee-1' }

test('statement quota applies after authorization and before parsing the upload', async () => {
  const { admin, member, limitedAdmin, base } = actors()
  await Promise.all(
    [limitedAdmin, member].flatMap(actor =>
      Array.from({ length: 60 }, () => limitStatement(actor.id)),
    ),
  )
  const response = await fetch(base + path, {
    method: 'POST',
    headers: {
      cookie: `funraise-session=${limitedAdmin.session}`,
      'content-type': 'application/json',
    },
    body: '{',
  })
  expect(response.status).toBe(429)
  expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0)
  await request(path, member, 403, {})
  await request(path, admin, 422, {})
})

test('statement comparison accepts only bounded, normalized administrator statements', async () => {
  const { admin, member, reviewer } = actors()
  const empty = { petitionId, entries: [] }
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
  expect(await request(path, admin, 200, empty)).toEqual({ matched: 0, discrepancies: [] })
})

test('statement pages cover every discrepancy once and reject malformed or stale cursors', async () => {
  const { admin } = actors()
  const entries = Array.from({ length: 250 }, (_, i) => ({
    ...row,
    eventReference: `adjustment:${i}`,
  }))
  const report = await request(path, admin, 200, { petitionId, entries })
  expect(report.matched).toBe(0)
  expect(report.discrepancies).toHaveLength(250)
  expect(report).not.toHaveProperty('nextCursor')
  const upload = { petitionId, entries: [...entries, row] }
  const first = await request(path, admin, 200, upload)
  expect(first.totalDiscrepancies).toBe(251)
  expect(first.discrepancies).toEqual(report.discrepancies)
  expect(first.nextCursor).toBeString()
  const last = await request(path, admin, 200, { ...upload, cursor: first.nextCursor })
  expect(last.nextCursor).toBeNull()
  expect(last.totalDiscrepancies).toBe(251)
  expect(last.discrepancies).toHaveLength(1)
  expect(last.discrepancies[0].eventReference).toBe(row.eventReference)
  await request(path, admin, 422, { ...upload, cursor: 'invalid' })
  await request(path, admin, 422, { ...upload, cursor: null })
  await request(path, admin, 409, { petitionId, entries, cursor: first.nextCursor })
})

test('statement uploads allow large valid payloads and cap the body at three MiB', async () => {
  const { admin } = actors()
  const entries = Array.from({ length: 600 }, (_, i) => ({
    ...row,
    eventReference: `adjustment:${String(i).padStart(128, '0')}`,
  }))
  const report = await request(path, admin, 200, { petitionId, entries })
  expect(report.totalDiscrepancies).toBe(entries.length)
  expect(report.discrepancies).toHaveLength(250)
  await request(path, admin, 413, { petitionId, entries: 'x'.repeat(3 * 1024 * 1024) })
})
