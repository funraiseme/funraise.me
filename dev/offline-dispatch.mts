import { psql } from '../backend/data-stores/psql/index.mts'
import { openPaymentDispatcher } from '../backend/queues/payments/enqueues.mts'
if (
  !new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-absent-') ||
  process.env.FUNRAISE_PREVIEW !== '1'
)
  throw new Error('Offline preview only')
const { queue, dispatchCollections } = openPaymentDispatcher()
try {
  await dispatchCollections()
} catch (err) {
  if (!(err instanceof Error && 'code' in err && err.code === '3D000')) throw err
  process.exitCode = 42
} finally {
  await Promise.all([queue.close(), psql.close()])
}
