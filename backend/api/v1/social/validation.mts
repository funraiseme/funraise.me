import type { Context } from '@jongleberry/api-server'
import { text, uuid } from '../../response-helpers.mts'
import type { NewPost } from '../../../services/social/publish.mts'
import type { TopicType } from '../../../services/social/topics.mts'

export function pledgeCursor(ctx: Context, field: 'cursor' | 'activity' = 'cursor') {
  const value = ctx.query[field]
  if (value === undefined) return undefined
  if (typeof value !== 'string') return ctx.throw(422, 'Invalid cursor')
  const parts = value.split('|')
  if (parts.length !== 4 || !/^\d{16}$/u.test(parts[0])) return ctx.throw(422, 'Invalid cursor')
  for (const id of parts.slice(1)) uuid(ctx, id)
  return value
}

const topicTypes = ['person', 'brand', 'charity'] as const
export function topicType(ctx: Context, value: unknown): TopicType {
  const valid = topicTypes.find(candidate => candidate === value)
  if (valid) return valid
  return ctx.throw(422, 'Invalid topic type')
}

const postTypes = ['discussion', 'petition', 'review'] as const
export function postType(ctx: Context, value: unknown): NewPost['type'] {
  const valid = postTypes.find(candidate => candidate === value)
  if (valid) return valid
  return ctx.throw(422, 'Invalid post type')
}

function deadline(ctx: Context, value: unknown): Date | null {
  if (value === undefined || value === null) return null
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(value)
  ) {
    return ctx.throw(422, 'Use a UTC timestamp for the petition deadline')
  }
  const parsed = new Date(value)
  // JavaScript normalizes impossible dates such as February 30 instead of rejecting them.
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 19) !== value.slice(0, 19) ||
    parsed.getTime() <= Date.now()
  )
    return ctx.throw(422, 'Choose a valid future deadline')
  return parsed
}

export function parsePost(ctx: Context, body: Record<string, unknown>): NewPost {
  const type = postType(ctx, body.type)
  const shared = {
    title: text(ctx, body.title, 180),
    body: text(ctx, body.body, 5000),
    topicId: uuid(ctx, body.topicId),
  }
  if (type !== 'petition' && body.expiresAt != null)
    return ctx.throw(422, 'Only petitions can expire')
  if (type === 'discussion') return { ...shared, type }
  if (type === 'review') {
    const rating = body.rating
    if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      return ctx.throw(422, 'Invalid review rating')
    }
    return { ...shared, type, rating }
  }
  if (!Array.isArray(body.charityIds) || !body.charityIds.length || body.charityIds.length > 25) {
    return ctx.throw(422, 'Choose 1 to 25 charities')
  }
  return {
    ...shared,
    type,
    expiresAt: deadline(ctx, body.expiresAt),
    charityIds: body.charityIds.map(id => uuid(ctx, id)),
  }
}
