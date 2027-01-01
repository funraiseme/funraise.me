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

export type ProcessorCoverage = {
  nextStartAt: string | null
  lastCheckedAt: string | null
  lastAttemptAt: string | null
  lastAttemptComplete: boolean | null
  backlogMinutes: number | null
}

export function processorHealth(cursor?: string, resolved = false) {
  return serverApi.get<
    ProcessorCoverage & {
      nextCursor: string | null
      items: Discrepancy[]
    }
  >('/api/v1/admin/processor', {
    searchParams: { cursor, state: resolved ? 'resolved' : undefined },
  })
}
