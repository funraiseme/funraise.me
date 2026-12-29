import { ApiError } from '@vouchington/api-client'
import { notFound } from 'next/navigation'
import { serverApi } from './instance'

type Inbox = {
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

export async function notifications(cursor?: string) {
  try {
    return await serverApi.get<Inbox>('/api/v1/notifications', { searchParams: { cursor } })
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) notFound()
    throw err
  }
}
