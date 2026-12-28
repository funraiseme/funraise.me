import { cache } from 'react'
import { ApiError } from '@vouchington/api-client'
import { notFound } from 'next/navigation'
import { serverApi } from './instance'

type History = {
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
    pledgedAt: string
    pledgedCents: string
    status: 'pledged' | 'approved' | 'ready' | 'submitted' | 'uncertain' | 'declined' | 'settled'
  }[]
  nextCursor: string | null
  hasNextPage: boolean
}

export const pledgeHistory = cache(async function pledgeHistory(cursor?: string) {
  try {
    return await serverApi.get<History>('/api/v1/me/pledges', { searchParams: { cursor } })
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) notFound()
    throw error
  }
})
