import { startSpan } from '../../services/tracing.mts'
import type { Job } from 'glide-mq'
import { PAYMENT_QUEUE } from '../../queues/payments/config.mts'
import { createPaymentWorker } from '../../queues/payments/queues.mts'
import { isChargeJob } from '../../queues/payments/types.mts'
import { collectPledge } from '../../services/payments/charges.mts'

export async function processPaymentJob(job: Pick<Job<unknown>, 'name' | 'data'>) {
  switch (job.name) {
    case 'collectPledge': {
      if (!isChargeJob(job.data)) throw new Error('Invalid payment job')
      const span = startSpan('worker', job.data.traceparent)
      try {
        await collectPledge(job.data.chargeId)
        span.finish('completed')
        return
      } catch {
        span.finish('failed')
        // Provider errors can contain private request details. The durable claim guards replays.
        throw new Error('Payment processing failed')
      }
    }
    default:
      throw new Error('Unknown payment job')
  }
}

export function openPaymentWorker() {
  const worker = createPaymentWorker(PAYMENT_QUEUE, processPaymentJob)
  return worker
}
