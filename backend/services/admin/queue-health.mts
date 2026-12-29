import { TimeUnit } from '@valkey/valkey-glide'
import { sessionValkeyClient } from '../../data-stores/valkey/clients.mts'
import { paymentQueueOptions, PAYMENT_QUEUE } from '../../queues/payments/config.mts'

function snapshotKey() {
  return `funraise:health:${paymentQueueOptions(PAYMENT_QUEUE).name}`
}

export async function recordQueueFailure() {
  await sessionValkeyClient.set(`${snapshotKey()}:failure`, new Date().toISOString(), {
    expiry: { type: TimeUnit.Seconds, count: 86400 },
  })
}

type Snapshot = { waiting: number; delayed: number; active: number; failed: number }
export async function publishHealth({ waiting, delayed, active, failed }: Snapshot) {
  await sessionValkeyClient.set(
    snapshotKey(),
    JSON.stringify({ waiting, delayed, active, failed, observedAt: new Date().toISOString() }),
    { expiry: { type: TimeUnit.Seconds, count: 180 } },
  )
}

export async function queueHealth() {
  const [value, failure] = await Promise.all([
    sessionValkeyClient.get(snapshotKey()),
    sessionValkeyClient.get(`${snapshotKey()}:failure`),
  ])
  if (!value) return null
  const data: unknown = JSON.parse(value.toString())
  if (
    !data ||
    typeof data !== 'object' ||
    !('waiting' in data) ||
    typeof data.waiting !== 'number' ||
    !('active' in data) ||
    typeof data.active !== 'number' ||
    !('failed' in data) ||
    typeof data.failed !== 'number' ||
    !('delayed' in data) ||
    typeof data.delayed !== 'number' ||
    !('observedAt' in data) ||
    typeof data.observedAt !== 'string' ||
    !Number.isFinite(Date.parse(data.observedAt))
  )
    return null
  const { waiting, delayed, active, failed, observedAt } = data
  return {
    waiting,
    delayed,
    active,
    failed,
    observedAt,
    lastFailedAt:
      failure && Number.isFinite(Date.parse(failure.toString())) ? failure.toString() : null,
  }
}
