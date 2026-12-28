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
    .then(() => undefined, () => console.error('Payment dispatch failed'))
    .finally(() => { dispatch = undefined })
}

let cursor: string | null = null
let pending: Promise<void> | undefined
function reconcile() {
  pending ??= reconcileSubmitted(cursor)
    .then(next => { cursor = next; return undefined }, () => console.error('Settlement sweep failed'))
    .finally(() => { pending = undefined })
}

try {
  await worker.waitUntilReady()
  console.info('Payment worker ready')
  sweep()
  reconcile()
  const settlementTimer = setInterval(reconcile, 15000)
  const timer = setInterval(sweep, 2000)
  await stop.promise
  clearInterval(timer)
  clearInterval(settlementTimer)
  await Promise.all([dispatch, pending])
} finally {
  await Promise.all([worker.close(), queue.close()])
  await psql.close()
}
