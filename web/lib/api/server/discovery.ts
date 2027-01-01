import { ApiError } from '@vouchington/api-client'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { serverApi } from './instance'

export type Kind = 'petition' | 'discussion' | 'topic' | 'charity'
export type Result = {
  id: string
  title: string
  type: 'petition' | 'discussion' | 'brand' | 'person' | 'charity'
  summary: string
  hasImage: boolean
}

export const discover = cache(async function discover(
  kind: Kind | 'post',
  q?: string,
  cursor?: string,
  id?: string,
  sort?: string,
  category?: string,
) {
  return serverApi.get<{ items: Result[]; nextCursor: string | null }>('/api/v1/discovery', {
    searchParams: { kind, q, cursor, id, sort, category },
  })
})

type PledgeTotals = {
  pledges: number
  settledPledges: number
  pledgedCents: string
  settledCents: string
}

export type CreatorResults = PledgeTotals & {
  petitions: number
  fulfilled: number
  supporters: number
  months: (PledgeTotals & { month: string })[]
  charities: (PledgeTotals & { id: string; name: string })[]
  nextCharityCursor: string | null
}

type MemberActivity = {
  creator?: CreatorResults
  profile: { id: string; name: string; following: boolean }
  items: { id: string; postId?: string; title: string; summary: string }[]
  nextCursor: string | null
}

export const memberActivity = cache(async function memberActivity(
  id: string,
  view: string,
  cursor?: string,
  charityCursor?: string,
) {
  try {
    return await serverApi.get<MemberActivity>(`/api/v1/users/${encodeURIComponent(id)}`, {
      searchParams: { view, cursor, charityCursor },
    })
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 422)) notFound()
    throw err
  }
})
