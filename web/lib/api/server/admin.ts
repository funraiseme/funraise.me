import { serverApi } from './instance'

export type RegistryEvidence = {
  modified: string
  checked: string
  digest: string
  stale: boolean
  name: string | null
  codes: string | null
} | null

type Page = { nextCursor: string | null }
type Petition = {
  expiresAt: string | null
  expired: boolean
  id: string
  title: string
  evidence: string | null
  queued: boolean
  challenged: boolean
  unverifiedCharities: string[]
}
export type Report = {
  postId: string
  resolution: 'hide' | 'dismiss' | null
  reviewer: string | null
  resolvedAt: string | null
  replyId: string | null
  createdAt: string
  id: string
  title: string
  body: string
  reason: string
  reporterName: string
}
type Account = { id: string; name: string; role: string; suspended: boolean }

export function petitions(cursor?: string) {
  return serverApi.get<Page & { petitions: Petition[] }>('/api/v1/admin/petitions', {
    searchParams: { cursor },
  })
}
export function reports(cursor?: string, history = false, postId?: string) {
  return serverApi.get<Page & { reports: Report[] }>('/api/v1/reports', {
    searchParams: { cursor, history, postId },
  })
}
export function accounts(cursor?: string) {
  return serverApi.get<Page & { users: Account[] }>('/api/v1/admin/accounts', {
    searchParams: { cursor },
  })
}
export function completionPermissions() {
  return serverApi.get<{ permissions: Record<string, boolean> }>('/api/v1/admin/permissions')
}
export function reviews() {
  return serverApi.get<{ settings: Record<string, boolean> }>('/api/v1/review-settings')
}

export type Charge = {
  availableCents: string
  verified: boolean
  grant: {
    id: string
    cents: string
    verificationReference: string
    requestedBy: string
    approved: boolean
    stale: boolean
  } | null
  id: string
  petitionId: string
  charity: string
  cents: string
  provider: string
  state: string
  held: boolean
  disputeHeld: boolean
  disputeReview: {
    id: string
    clear: boolean
    request: {
      id: string
      requestedBy: string
      verificationReference: string
      stale: boolean
    } | null
  } | null
  refundReview: 'sale' | 'credits' | 'ledger' | null
  refundRequest: {
    id: string
    requestedBy: string
    verificationReference: string
    refundCents: string
    stale: boolean
  } | null
  refundedCents: string
  requestedAt: string
  claimedAt: string | null
  reference: string | null
  noticeReviewable: boolean
  noticeRetryAvailable: boolean
  noticeClaimedAt: string | null
  sentAt: string | null
  attempts: number | null
}

type Allocation = {
  id: string
  charityName: string
  outstanding: number
  proposedCents: string
  approvedCents: string
  payoutsCents: string
  unmatched: number
}

export function grantAllocations(cursor?: string) {
  return serverApi.get<Page & { items: Allocation[] }>('/api/v1/admin/grants', {
    searchParams: { cursor },
  })
}

export function paymentOperations(state?: string, cursor?: string, charity?: string) {
  return serverApi.get<Page & { items: Charge[] }>('/api/v1/admin/payments', {
    searchParams: { state, cursor, charity },
  })
}

type Decision = { id: string; occurredAt: string; actor: string; subject: string; decision: string }
export function auditLog(cursor?: string, access = false) {
  return serverApi.get<Page & { items: Decision[] }>('/api/v1/admin/audit', {
    searchParams: { cursor, scope: access ? 'access' : undefined },
  })
}

type Eligibility = {
  registry: RegistryEvidence
  id: string
  name: string
  verifiedAt: string
  revision: string
  due: boolean
  legalName: string | null
  ein: string | null
}
export function verifiedCharities(cursor?: string, due = false) {
  return serverApi.get<Page & { items: Eligibility[] }>('/api/v1/admin/eligibility', {
    searchParams: { cursor, due: String(due) },
  })
}

type ReviewCounts = Record<
  | 'fulfillment'
  | 'reports'
  | 'charities'
  | 'collection'
  | 'grants'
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
  return serverApi.get<
    Page & {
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
    }
  >('/api/v1/admin/overview', { searchParams: { cursor } })
}
