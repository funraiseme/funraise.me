import { sendDeadlineNotices } from '../../services/notifications/deadlines.mts'
import { sendPaymentNotices } from '../../services/payments/notifications.mts'

export function scheduledSweep(run: () => Promise<unknown>, failure: string) {
  let pending: Promise<unknown> | undefined
  return {
    start: () => {
      pending ??= run()
        .catch(() => console.error(failure))
        .finally(() => {
          pending = undefined
        })
    },
    drain() {
      return pending ?? Promise.resolve()
    },
  }
}

// Slow deadline delivery must not delay the next payment receipt batch or vice versa.
export function notificationSweeps() {
  return {
    payments: scheduledSweep(sendPaymentNotices, 'Payment notification sweep failed'),
    deadlines: scheduledSweep(sendDeadlineNotices, 'Deadline notification sweep failed'),
  }
}
