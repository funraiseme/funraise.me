import type { ProcessorCoverage } from './processor'
import { serverApi } from './instance'

type ReviewCounts = Record<
  | 'fulfillment'
  | 'reports'
  | 'charities'
  | 'collection'
  | 'grants'
  | 'approvedGrants'
  | 'transfers'
  | 'discrepancies'
  | 'notices'
  | 'reviews'
  | 'removals'
  | 'removalsDue'
  | 'removalsWaiting'
  | 'uncertain'
  | 'submitted'
  | 'pendingDispatch',
  number
>
type StatementStatus = {
  petitionId: string
  checkedAt: string | null
  stale: boolean
  mismatch: boolean
}
export function overview(cursor?: string) {
  return serverApi.get<{
    nextCursor: string | null
    processor: ProcessorCoverage
    counts: ReviewCounts
    health: {
      waiting: number
      delayed: number
      active: number
      failed: number
      lastFailedAt: string | null
      observedAt: string
    } | null
    sweeps: {
      name: 'settlements' | 'refunds' | 'statements' | 'recovery'
      scanSeconds: number | null
      checkpointSeconds: number | null
      stalled: boolean
    }[]
    statements: StatementStatus[]
  }>('/api/v1/admin/overview', { searchParams: { cursor } })
}
