import type { PostType } from '../../lib/api/server/social'

export function postInput(form: FormData, type: PostType, topicId: string) {
  const title = form.get('title')
  const body = form.get('body')
  const deadline = form.get('expiresAt')
  const expiresAt = typeof deadline === 'string' && deadline ? new Date(`${deadline}Z`) : undefined
  if (expiresAt && !(expiresAt.getTime() > Date.now())) return null
  const ids = form.getAll('charity').filter(value => typeof value === 'string')
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    typeof body !== 'string' ||
    !body.trim() ||
    (type === 'petition' && (ids.length < 1 || ids.length > 25))
  )
    return null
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
