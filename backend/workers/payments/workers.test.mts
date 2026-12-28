import { expect, test } from 'bun:test'
import { processPaymentJob } from './workers.mts'

test('the worker rejects unknown jobs and invalid charge references before opening a claim', async () => {
  await expect(
    processPaymentJob({ name: 'unknown', data: { chargeId: Bun.randomUUIDv7() } }),
  ).rejects.toThrow()
  await expect(processPaymentJob({ name: 'collectPledge', data: null })).rejects.toThrow()
  await expect(
    processPaymentJob({ name: 'collectPledge', data: { chargeId: 'invalid' } }),
  ).rejects.toThrow()
})
