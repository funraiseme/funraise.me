import { checkProcessorReport } from '../../services/payments/processor-report.mts'
import { sendDeadlineNotices } from '../../services/notifications/deadlines.mts'
import { recoverPayments } from '../../services/payments/recovery.mts'
import { reconcileRefunds } from '../../services/payments/refunds.mts'
import { sendPaymentNotices } from '../../services/payments/notifications.mts'
import { reconcileSubmitted } from '../../services/payments/reconcile.mts'
import { psql } from '../../data-stores/psql/index.mts'
import { openPaymentDispatcher } from '../../queues/payments/enqueues.mts'
import { openPaymentWorker } from '../../workers/payments/workers.mts'

const { queue, dispatchCollections } = openPaymentDispatcher()
const worker = openPaymentWorker()
const stop = Promise.withResolvers<void>()
function shutdown() {
  stop.resolve()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)

let dispatch: Promise<void> | undefined
function sweep() {
  dispatch ??= dispatchCollections()
    .then(() => undefined)
    .catch(() => console.error('Payment dispatch failed'))
    .finally(() => {
      dispatch = undefined
    })
}

let notifying: Promise<void> | undefined
function notify() {
  notifying ??= Promise.all([
    sendPaymentNotices().catch(() => console.error('Payment notification sweep failed')),
    sendDeadlineNotices().catch(() => console.error('Deadline notification sweep failed')),
  ])
    .then(() => undefined)
    .finally(() => {
      notifying = undefined
    })
}

function pagedSweep(run: (cursor: string | null) => Promise<string | null>, failure: string) {
  let cursor: string | null = null
  let pending: Promise<void> | undefined
  return {
    start: () => {
      pending ??= run(cursor)
        .then(next => {
          cursor = next
          return undefined
        })
        .catch(() => console.error(failure))
        .finally(() => {
          pending = undefined
        })
    },
    drain() {
      return pending
    },
  }
}

const processor = pagedSweep(checkProcessorReport, 'Processor report unavailable')
const refunds = pagedSweep(reconcileRefunds, 'Refund sweep failed')
const recovery = pagedSweep(recoverPayments, 'Payment recovery sweep failed')
const settlements = pagedSweep(reconcileSubmitted, 'Settlement sweep failed')

try {
  await worker.waitUntilReady()
  console.info('Payment worker ready')
  sweep()
  settlements.start()
  notify()
  refunds.start()
  recovery.start()
  processor.start()
  const reportTimer = setInterval(processor.start, 15 * 60_000)
  const recoveryTimer = setInterval(recovery.start, 60000)
  const refundTimer = setInterval(refunds.start, 60000)
  const notificationTimer = setInterval(notify, 5000)
  const settlementTimer = setInterval(settlements.start, 15000)
  const timer = setInterval(sweep, 2000)
  await stop.promise
  clearInterval(reportTimer)
  clearInterval(notificationTimer)
  clearInterval(recoveryTimer)
  clearInterval(refundTimer)
  clearInterval(timer)
  clearInterval(settlementTimer)
  await Promise.all([
    dispatch,
    settlements.drain(),
    notifying,
    refunds.drain(),
    recovery.drain(),
    processor.drain(),
  ])
} finally {
  await Promise.all([worker.close(), queue.close()])
  await psql.close()
}
