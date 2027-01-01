import { cache } from 'react'
import { ApiError } from '@vouchington/api-client'
import { notFound } from 'next/navigation'
import { serverApi } from './instance'

type PledgeStatus =
  | 'pledged'
  | 'approved'
  | 'ready'
  | 'submitted'
  | 'uncertain'
  | 'declined'
  | 'settled'

export type PledgeOverview = Record<
  'active' | 'expiring' | 'expired' | 'processing' | 'problems' | 'receipts',
  { count: number; cents: string }
>

type History = {
  overview: PledgeOverview
  pledges: {
    petitionId: string
    title: string | null
    charityId: string
    charityName: string
    refundedCents: string
    receiptReference: string | null
    settledAt: string | null
    expiresAt: string | null
    expired: boolean
    cardReminder: boolean
    currentCard: boolean
    cardChangedAt: string | null
    choices: { id: string; name: string }[]
    retryChargeId: string | null
    revision: string
    pledgedAt: string
    pledgedCents: string
    status: PledgeStatus
  }[]
  nextCursor: string | null
  hasNextPage: boolean
}

export const pledgeHistory = cache(async function pledgeHistory(cursor?: string, history?: string) {
  try {
    return await serverApi.get<History>('/api/v1/me/pledges', {
      searchParams: { cursor, history, overview: '1' },
    })
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) notFound()
    throw err
  }
})

type Withdrawals = {
  items: {
    id: string
    title: string | null
    charityName: string
    pledgedCents: string
    pledgedAt: string
    withdrawnAt: string
  }[]
  nextCursor: string | null
  hasNextPage: boolean
}

export const withdrawnPledges = cache(async function withdrawnPledges(cursor?: string) {
  try {
    return await serverApi.get<Withdrawals>('/api/v1/me/withdrawn-pledges', {
      searchParams: { cursor },
    })
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) notFound()
    throw err
  }
})
