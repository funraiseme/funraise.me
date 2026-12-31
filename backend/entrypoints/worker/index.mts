import { sweepIntervals } from '../../services/payments/sweep-health.mts'
import { runSweepPage } from '../../services/payments/sweep-cursor.mts'
import { pruneReadNotifications } from '../../services/notifications/retention.mts'
import { publishHealth, recordQueueFailure } from '../../services/admin/queue-health.mts'
import { checkCharityRegistry } from '../../services/admin/registry.mts'
import { processVaultRemovals } from '../../services/payments/vault-removal.mts'
import { reconcileStatements } from '../../services/payments/statement-sweep.mts'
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
worker.on('failed', () => {
  void recordQueueFailure().catch(() => console.error('Queue failure timestamp unavailable'))
})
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

function scheduledSweep(run: () => Promise<void | null>, failure: string) {
  let pending: Promise<void | null> | undefined
  return {
    start: () => {
      pending ??= run()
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

async function reportQueue() {
  const { waiting, failed, active, delayed } = await queue.getJobCounts()
  await publishHealth({ waiting, failed, active, delayed })
  console.info(JSON.stringify({ event: 'payment_queue', waiting, failed, active, delayed }))
  return null
}

const registry = scheduledSweep(() => checkCharityRegistry(null), 'IRS registry unavailable')
const telemetry = scheduledSweep(reportQueue, 'Payment queue metrics unavailable')
const removals = scheduledSweep(processVaultRemovals, 'Vault removal sweep failed')
const statements = scheduledSweep(
  () => runSweepPage('statements', reconcileStatements),
  'Verified statement unavailable',
)
const processor = scheduledSweep(checkProcessorReport, 'Processor report unavailable')
const refunds = scheduledSweep(
  () => runSweepPage('refunds', reconcileRefunds),
  'Refund sweep failed',
)
const recovery = scheduledSweep(
  () => runSweepPage('recovery', recoverPayments),
  'Payment recovery sweep failed',
)
const settlements = scheduledSweep(
  () => runSweepPage('settlements', reconcileSubmitted),
  'Settlement sweep failed',
)

const retention = scheduledSweep(async () => {
  const removed = await pruneReadNotifications(process.env.READ_NOTIFICATION_RETENTION_DAYS)
  if (removed) console.info(JSON.stringify({ event: 'read_notifications_removed', removed }))
  return null
}, 'Read notification retention failed')

const schedules = [
  { task: retention, interval: 60_000 },
  { task: registry, interval: 6 * 60 * 60_000 },
  { task: telemetry, interval: 60_000 },
  { task: removals, interval: 60_000 },
  { task: statements, interval: sweepIntervals.statements },
  { task: processor, interval: 15 * 60_000 },
  { task: recovery, interval: sweepIntervals.recovery },
  { task: refunds, interval: sweepIntervals.refunds },
  { task: settlements, interval: sweepIntervals.settlements },
]

try {
  await worker.waitUntilReady()
  console.info('Payment worker ready')
  sweep()
  notify()
  const timers = schedules.map(({ task, interval }) => {
    task.start()
    return setInterval(task.start, interval)
  })
  const notificationTimer = setInterval(notify, 5000)
  const timer = setInterval(sweep, 2000)
  await stop.promise
  for (const handle of timers) clearInterval(handle)
  clearInterval(notificationTimer)
  clearInterval(timer)
  await Promise.all([dispatch, notifying, ...schedules.map(({ task }) => task.drain())])
} finally {
  await Promise.all([worker.close(), queue.close()])
  await psql.close()
}
