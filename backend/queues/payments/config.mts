import type { ConnectionOptions } from 'glide-mq'
import { createHash } from 'node:crypto'
import { paymentProvider } from '../../services/payments/gateway.mts'

export const PAYMENT_QUEUE = 'funraise'

export function paymentQueueOptions(queueName: typeof PAYMENT_QUEUE) {
  const url = new URL(process.env.VALKEY_URL ?? '')
  if (!['redis:', 'rediss:', 'valkey:', 'valkeys:'].includes(url.protocol)) {
    throw new Error('Unsupported queue protocol')
  }
  const connection: ConnectionOptions = {
    addresses: [{ host: url.hostname, port: Number(url.port || 6379) }],
    useTLS: url.protocol === 'rediss:' || url.protocol === 'valkeys:',
    credentials: url.password
      ? {
          username: decodeURIComponent(url.username) || 'default',
          password: decodeURIComponent(url.password),
        }
      : undefined,
  }
  const db = new URL(process.env.DATABASE_URL ?? '')
  const namespace = createHash('sha256').update(db.pathname).digest('hex').slice(0, 16)
  return { name: `${queueName}-${namespace}-${paymentProvider()}`, connection }
}
