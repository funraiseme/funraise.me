import { ApiError } from '@vouchington/api-client'
import type { PostType } from '../../lib/api/server/social'

export function postInput(form: FormData, type: PostType, topicId: string) {
  const title = form.get('title')
  const body = form.get('body')
  const deadline = form.get('expiresAt')
  const expiresAt = typeof deadline === 'string' && deadline ? new Date(`${deadline}Z`) : undefined
  if (expiresAt && !(expiresAt.getTime() > Date.now())) return 'deadline'
  const ids = form.getAll('charity').filter(value => typeof value === 'string')
  if (typeof title !== 'string' || !title.trim() || typeof body !== 'string' || !body.trim())
    return 'failed'
  if (type === 'petition' && (ids.length < 1 || ids.length > 25)) return 'charities'
  return {
    title: title.trim(),
    body: body.trim(),
    type,
    topicId,
    expiresAt: expiresAt?.toISOString(),
    charityIds: type === 'petition' ? ids : undefined,
    rating: type === 'review' ? Number(form.get('rating')) : undefined,
  }
}

export function publishFailure(error: unknown) {
  if (!(error instanceof ApiError) || error.status >= 500) return 'unconfirmed'
  if (error.status === 401) return 'session'
  if (error.status === 429) return 'limited'
  return 'failed'
}
