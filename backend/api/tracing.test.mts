import { expect, spyOn, test } from 'bun:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { guard } from './guard.mts'
import { collectionTrace, startSpan } from '../services/tracing.mts'
import { collectionFixture } from '../services/payments/collection-fixture.mts'
import { approveCompletion } from '../services/petitions/completion.mts'
import { pledgeCard } from '../services/petitions/pledge.mts'
import { attachCard } from '../services/payments/cards.mts'

const { admin, owner, petition, charity, dispatch, findCharge } = collectionFixture()
const root = 'd03d54a4d268492bba9911e3b30462ba'
const parent = 'd926641ca55a487a'

test('the original trace survives the collection transaction, dispatch and GlideMQ delivery', async () => {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 2500)
  await approveCompletion(admin, petition, 'Complete')
  const lines: string[] = []
  using log = spyOn(console, 'info').mockImplementation((line: string) => {
    lines.push(line)
  })
  await using server = createServer(
    guard(async (_req, res) => {
      await dispatch(1)
      res.end()
    }, true),
  ).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected ephemeral listener')
  const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/test?private=never-log`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', traceparent: `00-${root}-${parent}-01` },
  })
  expect(response.status).toBe(200)
  expect(response.headers.get('X-Trace-Id')).toBe(root)
  expect(collectionTrace()).toBeNull()
  const records = lines.filter(line => line.includes(root)).map(line => JSON.parse(line))
  const api = records.find(row => row.service === 'api')
  const dispatchSpan = records.find(row => row.service === 'dispatch')
  const worker = records.find(row => row.service === 'worker')
  expect(api).toMatchObject({ traceId: root, parentId: parent, status: 200 })
  expect(dispatchSpan).toMatchObject({ traceId: root, parentId: api.spanId, status: 'completed' })
  expect(worker).toMatchObject({
    traceId: root,
    parentId: dispatchSpan.spanId,
    status: 'completed',
  })
  const charge = await findCharge()
  for (const value of [owner, petition, card, charge, 'never-log'])
    expect(lines.join('')).not.toContain(value)
  expect(log).toHaveBeenCalled()
  expect(records).toHaveLength(3)
})

test('invalid, absent and zero trace context generate independent clean roots', () => {
  const roots = new Set<string>()
  for (const raw of [
    null,
    {},
    'private',
    `00-${root}-${parent}-01
`,
    `00-${'0'.repeat(32)}-${parent}-01`,
    `00-${root}-${'0'.repeat(16)}-01`,
  ]) {
    const span = startSpan('worker', raw)
    expect(span.context).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/u)
    roots.add(span.context.slice(3, 35))
  }
  expect(roots.size).toBe(6)
  expect(roots.has(root)).toBe(false)
})
