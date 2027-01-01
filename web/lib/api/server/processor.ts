import { serverApi } from './instance'

type Discrepancy = {
  id: string
  reference: string
  kind: 'settlement' | 'refund'
  expectedCents: string
  firstSeenAt: string
  lastSeenAt: string
  resolvedAt: string | null
  note: string | null
}

export function processorHealth(cursor?: string, resolved = false) {
  return serverApi.get<{
    nextCursor: string | null
    nextStartAt: string | null
    lastCheckedAt: string | null
    lastAttemptAt: string | null
    lastAttemptComplete: boolean | null
    backlogMinutes: number | null
    items: Discrepancy[]
  }>('/api/v1/admin/processor', {
    searchParams: { cursor, state: resolved ? 'resolved' : undefined },
  })
}
