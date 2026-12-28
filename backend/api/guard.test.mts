import { expect, test } from 'bun:test'
import { limitStatement } from './guard.mts'

test('statement comparisons share a rolling quota per administrator across concurrent requests', async () => {
  const userId = Bun.randomUUIDv7()
  const attempts = await Promise.all(Array.from({ length: 61 }, () => limitStatement(userId)))
  const rejected = attempts.filter(attempt => attempt.limited)
  expect(rejected).toHaveLength(1)
  expect(rejected[0].retryAfterSeconds).toBeGreaterThan(0)
  expect(rejected[0].retryAfterSeconds).toBeLessThanOrEqual(60)
  expect((await limitStatement(userId)).limited).toBe(true)
  expect((await limitStatement(Bun.randomUUIDv7())).limited).toBe(false)
})
