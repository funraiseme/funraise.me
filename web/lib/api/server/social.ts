import type { RegistryEvidence } from './admin'
import { ApiError } from '@vouchington/api-client'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { serverApi } from './instance'

const topicTypes = ['person', 'brand', 'charity'] as const
export type TopicType = (typeof topicTypes)[number]
type CharityProfile = { legalName: string; ein: string; website: string }
type CharityApplication = CharityProfile & {
  registry: RegistryEvidence
  own: boolean
  id: string
  name: string
  charityId: string
  evidence: string
  createdAt: string
}
export type ApplicationStatus = {
  pending?: boolean
  rejectionReason?: string | null
  profile?: CharityProfile | null
  limits: { legalName: number; website: number; evidence: number }
}
export type Topic = {
  id: string
  type: TopicType
  name: string
  verified: boolean
  publicFigure: boolean
  reviewable: boolean
}
const postTypes = ['petition', 'discussion', 'review'] as const
export type PostType = (typeof postTypes)[number]
export type Reply = {
  id: string
  body: string
  authorId: string | null
  authorName: string
  following: boolean
  createdAt: string
}
export type Post = Reply & {
  type: PostType
  title: string
  topicId: string
  topicName: string
  rating: number | null
  pledgedCents: string
  charities: {
    id: string
    name: string
    verified: boolean
    pledgedCents: string
    ownCents: string | null
  }[]
  expiresAt: string | null
  expired: boolean
  completed: boolean
  hasImage: boolean
}
type Pledge = {
  petitionId: string
  title: string
  authorId: string
  authorName: string
  charityId: string
  charityName: string
  createdAt: string
}
type Page = { nextCursor: string | null }

export const topics = cache(async function topics(
  type?: TopicType,
  cursor?: string,
  verified?: boolean,
) {
  return serverApi.get<Page & { topics: Topic[] }>('/api/v1/topics', {
    searchParams: { type, cursor, verified },
  })
})

export const readTopic = cache(async function readTopic(id: string) {
  try {
    const data = await serverApi.get<{ topic: Topic & { application?: ApplicationStatus } }>(
      `/api/v1/topics/${encodeURIComponent(id)}`,
    )
    return data.topic
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound()
    throw err
  }
})

export const posts = cache(async function posts(
  type: PostType,
  following: boolean,
  topicId?: string,
  cursor?: string,
) {
  return serverApi.get<Page & { posts: Post[] }>('/api/v1/posts', {
    searchParams: { type, following: following || undefined, topicId, cursor },
  })
})

export const readPost = cache(async function readPost(id: string, cursor?: string) {
  try {
    return await serverApi.get<Page & { post: Post; replies: Reply[] }>(
      `/api/v1/posts/${encodeURIComponent(id)}`,
      {
        searchParams: { cursor },
      },
    )
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound()
    throw err
  }
})

export const followedPledges = cache(async function followedPledges(cursor?: string) {
  return serverApi.get<Page & { pledges: Pledge[] }>('/api/v1/following/pledges', {
    searchParams: { cursor },
  })
})

export const people = cache(async function people(cursor?: string) {
  return serverApi.get<Page & { users: { id: string; name: string; following: boolean }[] }>(
    '/api/v1/users',
    { searchParams: { cursor } },
  )
})

export function pendingCharities(cursor?: string) {
  return serverApi.get<Page & { applications: CharityApplication[]; reasonLimit: number }>(
    '/api/v1/admin/charity-applications',
    { searchParams: { cursor } },
  )
}
