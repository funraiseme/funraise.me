import { ApiError } from '@vouchington/api-client'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { serverApi } from './instance'

type History = {
  items: { id: string; sourceAt: string; recordedAt: string; mismatch: boolean | null }[]
  nextCursor: string | null
  hasNextPage: boolean
}

export const statementHistory = cache(async function statementHistory(id: string, cursor?: string) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(id))
    notFound()
  try {
    return await serverApi.get<History>(`/api/v1/accounting/${id}/history`, {
      searchParams: { cursor },
    })
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 422)) notFound()
    throw err
  }
})
