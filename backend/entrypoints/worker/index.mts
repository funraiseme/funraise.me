import { reconcileRefunds } from '../../services/payments/refunds.mts'
import { sendPaymentNotices } from '../../services/payments/notifications.mts'
import { reconcileSubmitted } from '../../services/payments/reconcile.mts'
import { psql } from '../../data-stores/psql/index.mts'
import { dispatchCollections } from '../../queues/payments/enqueues.mts'
import { openPaymentQueue } from '../../queues/payments/index.mts'
import { openPaymentWorker } from '../../workers/payments/index.mts'

const queue = openPaymentQueue()
const worker = openPaymentWorker()
const stop = Promise.withResolvers<void>()
function shutdown() {
  stop.resolve()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)

let dispatch: Promise<void> | undefined
function sweep() {
  dispatch ??= dispatchCollections(queue)
    .then(() => undefined)
    .catch(() => console.error('Payment dispatch failed'))
    .finally(() => {
      dispatch = undefined
    })
}

let notifying: Promise<void> | undefined
function notify() {
  notifying ??= sendPaymentNotices()
    .then(() => undefined)
    .catch(() => console.error('Payment notification sweep failed'))
    .finally(() => {
      notifying = undefined
    })
}

let refundCursor: string | null = null
let checkingRefunds: Promise<void> | undefined
function refunds() {
  checkingRefunds ??= reconcileRefunds(refundCursor)
    .then(next => {
      refundCursor = next
      return undefined
    })
    .catch(() => console.error('Refund sweep failed'))
    .finally(() => {
      checkingRefunds = undefined
    })
}

let cursor: string | null = null
let pending: Promise<void> | undefined
function reconcile() {
  pending ??= reconcileSubmitted(cursor)
    .then(next => {
      cursor = next
      return undefined
    })
    .catch(() => console.error('Settlement sweep failed'))
    .finally(() => {
      pending = undefined
    })
}

try {
  await worker.waitUntilReady()
  console.info('Payment worker ready')
  sweep()
  reconcile()
  notify()
  refunds()
  const refundTimer = setInterval(refunds, 60000)
  const notificationTimer = setInterval(notify, 5000)
  const settlementTimer = setInterval(reconcile, 15000)
  const timer = setInterval(sweep, 2000)
  await stop.promise
  clearInterval(notificationTimer)
  clearInterval(refundTimer)
  clearInterval(timer)
  clearInterval(settlementTimer)
  await Promise.all([dispatch, pending, notifying, checkingRefunds])
} finally {
  await Promise.all([worker.close(), queue.close()])
  await psql.close()
}
