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
  return async (ids: string[]) => {
    await queue.addBulk(
      ids.map(chargeId => ({
        name,
        data: { chargeId },
        opts: { ...options, jobId: `charge-${chargeId}` },
      })),
    )
  }
}
