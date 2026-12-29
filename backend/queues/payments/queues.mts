import { startSpan } from '../../services/tracing.mts'
import { Queue, Worker, type Job, type JobOptions } from 'glide-mq'
import { paymentQueueOptions, type PAYMENT_QUEUE } from './config.mts'
import type { ChargeJob } from './types.mts'

export function createPaymentQueue(queueName: typeof PAYMENT_QUEUE) {
  const { name, connection } = paymentQueueOptions(queueName)
  const queue = new Queue<ChargeJob, void>(name, {
    connection,
  })
  queue.on('error', () => console.error('Payment queue connection failed'))
  return queue
}

export function createPaymentWorker(
  queueName: typeof PAYMENT_QUEUE,
  processor: (job: Job<ChargeJob, void>) => Promise<void>,
) {
  const { name, connection } = paymentQueueOptions(queueName)
  const worker = new Worker<ChargeJob, void>(name, processor, {
    connection,
    concurrency: 4,
    blockTimeout: 500,
    // Revisit throttled jobs each provider window. GlideMQ enforces the shared lane cap.
    promotionInterval: 1000,
  })
  worker.on('error', () => console.error('Payment worker connection failed'))
  worker.on('failed', () => console.error('Payment job failed'))
  return worker
}

export function createChargeBatch(
  queue: Queue<ChargeJob, void>,
  name: 'collectPledge',
  options: JobOptions,
) {
  return async (rows: { id: string; trace_parent: string | null }[]) => {
    const batch = rows.map(row => ({
      chargeId: row.id,
      span: startSpan('dispatch', row.trace_parent),
    }))
    let accepted = false
    try {
      await queue.addBulk(
        batch.map(({ chargeId, span }) => ({
          name,
          data: { chargeId, traceparent: span.context },
          opts: { ...options, jobId: `charge-${chargeId}` },
        })),
      )
      accepted = true
    } finally {
      for (const { span } of batch) span.finish(accepted ? 'completed' : 'failed')
    }
  }
}
