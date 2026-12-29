'use client'

import type { PostType, Topic, TopicType } from '../server/social'
import { clientApi } from './instance'

export function createTopic(name: string, type: TopicType) {
  return clientApi.post<{ id: string }>('/api/v1/topics', { name, type })
}

export function loadTopics(cursor: string, type?: TopicType) {
  return clientApi.get<{ topics: Topic[]; nextCursor: string | null }>('/api/v1/topics', {
    searchParams: { cursor, type, verified: type === 'charity' || undefined },
  })
}

export function publishPost(input: {
  type: PostType
  title: string
  body: string
  topicId: string
  charityIds?: string[]
  expiresAt?: string
  rating?: number
}) {
  return clientApi.post<{ id: string; duplicate?: boolean }>('/api/v1/posts', input)
}

export function addReply(postId: string, body: string) {
  return clientApi.post<{ id: string }>(`/api/v1/posts/${encodeURIComponent(postId)}/replies`, {
    body,
  })
}

export function setFollow(id: string, following: boolean) {
  return clientApi.post<{ following: boolean }>(`/api/v1/users/${encodeURIComponent(id)}/follow`, {
    following,
  })
}

export function report(postId: string, reason: string, replyId?: string) {
  return clientApi.post<{ id: string; duplicate?: boolean }>('/api/v1/reports', {
    postId,
    reason,
    replyId,
  })
}

export function applyForReview(
  id: string,
  details: { legalName: string; ein: string; website: string; evidence: string },
) {
  return clientApi.post<{ id: string }>(
    `/api/v1/topics/${encodeURIComponent(id)}/applications`,
    details,
  )
}

export function reviewCharity(
  id: string,
  decision: { action: 'approve' } | { action: 'reject'; reason: string },
) {
  return clientApi.post<{ ok: true }>(
    `/api/v1/admin/charity-applications/${encodeURIComponent(id)}`,
    decision,
  )
}
