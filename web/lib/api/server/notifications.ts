import { ApiError } from '@vouchington/api-client'
import { notFound } from 'next/navigation'
import { serverApi } from './instance'

export type Update = {
  key: string
  petitionId: string
  title: string | null
  charity: string
  kind: 'submitted' | 'approved' | 'settlement' | 'declined' | 'uncertain' | 'refund' | 'payout'
  occurredAt: string
  cents: string | null
}
type Inbox = {
  updates: Update[]
  nextUpdateCursor: string | null
  preferences: { reminders: boolean; expirations: boolean }
  items: {
    id: string
    actorName: string
    postId: string | null
    title: string | null
    createdAt: string
    read: boolean
  }[]
  nextCursor: string | null
}

export async function notifications(cursor?: string, activity?: string) {
  try {
    return await serverApi.get<Inbox>('/api/v1/notifications', {
      searchParams: { cursor, activity },
    })
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) notFound()
    throw err
  }
}
