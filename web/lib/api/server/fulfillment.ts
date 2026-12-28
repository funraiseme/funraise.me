import { serverApi } from './instance'

type Submission = { id: string; kind: 'evidence' | 'challenge'; body: string }
type Review = Submission & {
  title: string
  petitionId: string
  approval: string | null
  own: boolean
}
type Decision = 'accept' | 'dismiss'
type Result = Submission & { resolution: Decision | null; reason: string | null }
type Page<T> = { items: T[]; nextCursor: string | null }

export function memberEvidence(id: string, cursor?: string) {
  return serverApi.get<Page<Result> & { approval: string | null; queued: boolean }>(
    `/api/v1/petitions/${encodeURIComponent(id)}/fulfillment`,
    { searchParams: { cursor } },
  )
}

export function pendingEvidence(cursor?: string) {
  return serverApi.get<Page<Review>>('/api/v1/admin/fulfillment', { searchParams: { cursor } })
}
