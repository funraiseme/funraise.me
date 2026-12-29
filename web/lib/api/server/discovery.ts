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
) {
  return serverApi.get<{ items: Result[]; nextCursor: string | null }>('/api/v1/discovery', {
    searchParams: { kind, q, cursor, id },
  })
})
