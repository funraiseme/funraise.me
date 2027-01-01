import { expect, spyOn, test } from 'bun:test'
import * as receipts from '../../services/payments/notifications.mts'
import * as reminders from '../../services/notifications/deadlines.mts'
import { notificationSweeps } from './schedules.mts'

test('slow deadlines do not overlap or delay later payment receipt batches', async () => {
  const held = Promise.withResolvers<number>()
  using deadline = spyOn(reminders, 'sendDeadlineNotices').mockReturnValue(held.promise)
  using receipt = spyOn(receipts, 'sendPaymentNotices').mockResolvedValue(1)
  const { payments, deadlines } = notificationSweeps()
  deadlines.start()
  payments.start()
  const pending = deadlines.drain()
  try {
    await payments.drain()
    deadlines.start()
    payments.start()
    expect(deadline).toHaveBeenCalledTimes(1)
    expect(receipt).toHaveBeenCalledTimes(2)
    expect(deadlines.drain()).toBe(pending)
  } finally {
    held.resolve(2)
    await Promise.all([pending, payments.drain()])
  }
  await expect(deadlines.drain()).resolves.toBeUndefined()
})

test('a failed payment sweep releases its slot without exposing delivery details', async () => {
  using log = spyOn(console, 'error').mockImplementation(() => {})
  using receipt = spyOn(receipts, 'sendPaymentNotices')
    .mockRejectedValueOnce(new Error('private delivery detail'))
    .mockResolvedValue(1)
  const { payments } = notificationSweeps()
  payments.start()
  await payments.drain()
  expect(log.mock.calls).toEqual([['Payment notification sweep failed']])
  payments.start()
  await payments.drain()
  expect(receipt).toHaveBeenCalledTimes(2)
})
