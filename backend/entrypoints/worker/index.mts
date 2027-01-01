import { notificationSweeps, scheduledSweep } from './schedules.mts'
import { sweepIntervals } from '../../services/payments/sweep-health.mts'
import { runSweepPage } from '../../services/payments/sweep-cursor.mts'
import { pruneReadNotifications } from '../../services/notifications/retention.mts'
import { publishHealth, recordQueueFailure } from '../../services/admin/queue-health.mts'
import { checkCharityRegistry } from '../../services/admin/registry.mts'
import { processVaultRemovals } from '../../services/payments/vault-removal.mts'
import { reconcileStatements } from '../../services/payments/statement-sweep.mts'
import { checkProcessorReport } from '../../services/payments/processor-report.mts'
import { recoverPayments } from '../../services/payments/recovery.mts'
import { reconcileRefunds } from '../../services/payments/refunds.mts'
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

const notices = notificationSweeps()
const schedules = [
  { task: scheduledSweep(dispatchCollections, 'Payment dispatch failed'), interval: 2000 },
  { task: notices.payments, interval: 5000 },
  { task: notices.deadlines, interval: 5000 },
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
  const timers = schedules.map(({ task, interval }) => {
    task.start()
    return setInterval(task.start, interval)
  })
  await stop.promise
  for (const handle of timers) clearInterval(handle)
  await Promise.all(schedules.map(({ task }) => task.drain()))
} finally {
  await Promise.all([worker.close(), queue.close()])
  await psql.close()
}
