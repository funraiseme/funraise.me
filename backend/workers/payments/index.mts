import { Worker, type Job } from 'glide-mq'
import { paymentQueueOptions, type ChargeJob } from '../../queues/payments/index.mts'
import { collectPledge } from '../../services/payments/charges.mts'

export function openPaymentWorker() {
  const { name, connection } = paymentQueueOptions()
  const worker = new Worker<ChargeJob, void>(
    name,
    async (job: Job<ChargeJob, void>) => {
      if (job.name !== 'collectPledge') throw new Error('Unknown payment job')
      try {
        await collectPledge(job.data.chargeId)
      } catch {
        // Provider errors can contain private request details. Replays are guarded by the durable claim.
        throw new Error('Payment processing failed')
      }
    },
    { connection, concurrency: 4, blockTimeout: 500 },
  )
  worker.on('error', () => console.error('Payment worker connection failed'))
  worker.on('failed', () => console.error('Payment job failed'))
  return worker
}
